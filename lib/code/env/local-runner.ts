/**
 * A folder on the user's computer, reached through the Atlas runner
 * (`runner/atlas-runner.mjs`).
 *
 * Implements the same `Workspace` the browser sandbox does, so the agent, the
 * tools, the editor and the tree work unchanged; it adds what only a real
 * machine has: server-side search and git.
 *
 * The disk is the source of truth here: nothing is copied into browser
 * storage. The pairing token lives only in this tab's sessionStorage.
 */

import { callRunner as call, lineOf, runnerInfo, type RunnerCreds, type RunnerInfo } from "@/lib/computer/runner";
import { serverScript } from "@/lib/browser/bridge/script";
import { isTextPath, type FileContent } from "../project/files";
import type { ExecOptions, FileEntry, ProcessHandle, ShellSession, Workspace } from "../workspace";

export interface GrepMatch {
  path: string;
  line: number;
  text: string;
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface LocalWorkspace extends Workspace {
  readonly info: RunnerInfo;
  grep(q: { pattern: string; path?: string; glob?: string; ignoreCase?: boolean; maxResults?: number }): Promise<GrepMatch[]>;
  git(args: string[]): Promise<GitResult>;
  /** Everything this page started there ends. */
  leave(): void;
  /** The address under which a server of this computer can be shown here. */
  openPort(port: number): Promise<string>;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function connectLocalWorkspace(creds: RunnerCreds): Promise<LocalWorkspace> {
  const info = await runnerInfo(creds);
  const line = lineOf(creds);
  let active: { kill: () => void } | null = null;

  // ── Servers ──
  type OnPort = (port: number, type: "open" | "close", url: string) => void;
  const ready = new Set<(port: number, url: string) => void>();
  const ports = new Set<OnPort>();
  const pages = new Map<number, string>();
  line.onPort((port, open) => {
    if (!open) {
      pages.delete(port);
      return ports.forEach((f) => f(port, "close", ""));
    }
    void call<{ url: string }>(creds, "/v1/preview", { port, script: serverScript(window.location.origin) }).then(
      ({ url }) => {
        const again = pages.has(port);
        pages.set(port, url);
        ports.forEach((f) => f(port, "open", url));
        if (!again) ready.forEach((f) => f(port, url));
      },
      () => {},
    );
  });

  const readRaw = async (path: string): Promise<FileContent> => {
    const r = await call<{ content?: string; binary?: boolean; base64?: string }>(creds, "/v1/read", { path });
    return r.binary ? fromBase64(r.base64 ?? "") : (r.content ?? "");
  };

  const ws: LocalWorkspace = {
    kind: "local",
    info,
    async listFiles(): Promise<FileEntry[]> {
      return (await call<{ files: FileEntry[] }>(creds, "/v1/list", {})).files;
    },
    async readFile(path) {
      if (!isTextPath(path)) throw new Error(`${path} is a binary file`);
      const c = await readRaw(path);
      if (typeof c !== "string") throw new Error(`${path} is a binary file`);
      return c;
    },
    readRaw,
    async writeFile(path, content) {
      await call(creds, "/v1/write", typeof content === "string" ? { path, content } : { path, base64: toBase64(content) });
    },
    async deleteFile(path) {
      await call(creds, "/v1/delete", { path });
    },
    async exists(path) {
      return (await call<{ exists: boolean }>(creds, "/v1/stat", { path })).exists;
    },
    async reset() {
      throw new Error("A folder on your computer is not replaced from Atlas.");
    },
    async exec(command, onChunk, timeoutMs = 120_000, opts: ExecOptions = {}) {
      let output = "";
      let stopped = false;
      const p = await line.start({ kind: "command", command, cwd: opts.cwd, timeoutMs, env: opts.env }, (d) => {
        output += d;
        onChunk?.(d);
      });
      const mine = {
        kill: () => {
          stopped = true;
          p.kill();
        },
      };
      active = mine;
      const { code, timedOut } = await p.exit;
      if (active === mine) active = null;
      return stopped ? { code: 130, output: `${output}\n[stopped]`.trim() } : { code, output, timedOut };
    },
    async spawn(command, onChunk, opts: ExecOptions = {}): Promise<ProcessHandle> {
      // No timeout: it runs until it ends or is killed.
      const p = await line.start({ kind: "command", command, cwd: opts.cwd, timeoutMs: 0, env: opts.env }, onChunk);
      return { exit: p.exit.then((r) => r.code), kill: p.kill };
    },
    killActive() {
      active?.kill();
      active = null;
    },
    onServerReady: (cb) => void ready.add(cb),
    onPort: (cb) => void ports.add(cb),
    async openShell(onData, size) {
      if (info.noExec) return null;
      if (!info.terminal) return lineShell(ws, info, onData);
      const p = await line.start({ kind: "terminal", cols: size.cols, rows: size.rows }, onData);
      return { write: p.write, resize: p.resize, kill: p.kill, exit: p.exit.then((r) => r.code) };
    },
    leave: () => line.close(),
    async openPort(port) {
      const { url } = await call<{ url: string }>(creds, "/v1/preview", { port, script: serverScript(window.location.origin) });
      return url;
    },
    async grep(q) {
      return (await call<{ matches: GrepMatch[] }>(creds, "/v1/grep", q)).matches;
    },
    async git(args) {
      return call<GitResult>(creds, "/v1/git", { args });
    },
  };
  return ws;
}

/**
 * A terminal without a pseudo-terminal, for a runner that has no package to
 * open one with. Lines are edited here (echo, backspace, Ctrl+C) and each
 * one runs as a command; `cd` is tracked here so the next command starts in
 * the same folder. Full-screen programs (vim, top) do not work; everything
 * line-based does.
 */
export function lineShell(ws: Workspace & { info?: RunnerInfo }, info: RunnerInfo, onData: (d: string) => void): ShellSession {
  let line = "";
  let cwd = "";
  /** A line is running (a command, or a `cd` being checked). */
  let busy = false;
  /** Keys typed while busy: replayed at the next prompt, as a terminal does. */
  let typeAhead = "";
  let closed = false;
  let resolveExit: (n: number) => void = () => {};
  const exit = new Promise<number>((r) => (resolveExit = r));
  const prompt = () => onData(`\r\n\x1b[38;5;208m${info.name}${cwd ? `/${cwd}` : ""}\x1b[0m $ `);

  const finish = () => {
    busy = false;
    prompt();
    const queued = typeAhead;
    typeAhead = "";
    if (queued) feed(queued);
  };

  const run = async (cmd: string) => {
    const trimmed = cmd.trim();
    if (!trimmed) return prompt();
    busy = true;
    const cd = /^cd(?:\s+(.*))?$/.exec(trimmed);
    if (cd) {
      const target = (cd[1] ?? "").trim().replace(/^["']|["']$/g, "");
      const next = !target || target === "~" ? "" : resolveCd(cwd, target);
      if (next === null) {
        onData("\r\ncd: that leaves the project folder");
      } else if (next && !(await ws.exists(`${next}/.`).catch(() => false))) {
        onData(`\r\ncd: ${target}: no such folder`);
      } else cwd = next;
      return finish();
    }
    onData("\r\n");
    const r = await ws
      .exec(trimmed, (d) => onData(d.replace(/\r?\n/g, "\r\n")), 600_000, { cwd: cwd || undefined })
      .catch((e) => ({ code: 1, output: String((e as Error).message) }));
    if (r.code !== 0) onData(`\r\n\x1b[2m[exit ${r.code}]\x1b[0m`);
    finish();
  };

  function feed(data: string) {
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      if (ch === "\x03") {
        typeAhead = "";
        if (busy) {
          ws.killActive();
          onData("^C");
        } else {
          line = "";
          onData("^C");
          prompt();
        }
      } else if (busy) {
        // Input to a running command needs a pty; keep it for the next prompt.
        typeAhead += ch;
      } else if (ch === "\r") {
        const cmd = line;
        line = "";
        void run(cmd);
        // Whatever follows in this chunk waits for that line to finish.
        if (busy) typeAhead += data.slice(i + 1);
        if (busy) return;
      } else if (ch === "\x7f" || ch === "\b") {
        if (line) {
          line = line.slice(0, -1);
          onData("\b \b");
        }
      } else if (ch >= " " || ch === "\t") {
        line += ch;
        onData(ch);
      }
    }
  }

  onData(`\x1b[2mConnected to ${info.root} (line mode: each line runs as a command).\x1b[0m`);
  prompt();

  return {
    write(data) {
      if (!closed) feed(data);
    },
    resize() {},
    kill() {
      closed = true;
      ws.killActive();
      resolveExit(0);
    },
    exit,
  };
}

/** `cd` target relative to the project root, or null when it would leave it. */
export function resolveCd(cwd: string, target: string): string | null {
  const parts = target.startsWith("/") ? [] : cwd.split("/").filter(Boolean);
  for (const seg of target.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

