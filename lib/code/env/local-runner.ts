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

import { isTextPath, type FileContent } from "../project/files";
import type { ExecOptions, ExecResult, FileEntry, ProcessHandle, ShellSession, Workspace } from "../workspace";

export interface RunnerInfo {
  name: string;
  root: string;
  version: string;
  readOnly: boolean;
  noExec: boolean;
  git: boolean;
  ripgrep: boolean;
  platform: string;
}

export interface RunnerCreds {
  url: string;
  token: string;
}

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
}

export class RunnerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Only this computer: anything else is not a runner Atlas should send a token to. */
export function isLocalRunnerUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && !!u.port;
  } catch {
    return false;
  }
}

async function call<T>(creds: RunnerCreds, route: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${creds.url}${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: "no-store",
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new RunnerError("The runner is not reachable. Is it still running on this computer?", 0);
  }
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new RunnerError(j.error ?? `The runner answered ${res.status}.`, res.status);
  return j;
}

export async function runnerInfo(creds: RunnerCreds): Promise<RunnerInfo> {
  if (!isLocalRunnerUrl(creds.url)) throw new RunnerError("A runner address must be http://127.0.0.1:<port> or localhost.", 0);
  return call<RunnerInfo>(creds, "/v1/info");
}

/** Read an NDJSON command stream: output chunks, then the exit line. */
async function streamExec(
  creds: RunnerCreds,
  body: { command: string; cwd?: string; timeoutMs?: number; env?: Record<string, string> },
  onChunk: ((s: string) => void) | undefined,
  signal: AbortSignal,
): Promise<ExecResult> {
  const res = await fetch(`${creds.url}/v1/exec`, {
    method: "POST",
    headers: { Authorization: `Bearer ${creds.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).catch((e) => {
    if ((e as Error).name === "AbortError") throw e;
    throw new RunnerError("The runner is not reachable.", 0);
  });
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    return { code: 126, output: j.error ?? `The runner refused the command (${res.status}).` };
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let output = "";
  let exit: { code: number; timedOut: boolean } | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      try {
        const m = JSON.parse(line) as { t: "o"; d: string } | { t: "x"; code: number; timedOut: boolean };
        if (m.t === "o") {
          output += m.d;
          onChunk?.(m.d);
        } else exit = { code: m.code, timedOut: m.timedOut };
      } catch {
        /* a partial line is completed by the next chunk */
      }
    }
  }
  return { code: exit?.code ?? 1, output, timedOut: exit?.timedOut };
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
  let active: AbortController | null = null;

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
      const ctrl = new AbortController();
      active = ctrl;
      try {
        return await streamExec(creds, { command, cwd: opts.cwd, timeoutMs, env: opts.env }, onChunk, ctrl.signal);
      } catch (e) {
        if ((e as Error).name === "AbortError") return { code: 130, output: "[stopped]" };
        throw e;
      } finally {
        if (active === ctrl) active = null;
      }
    },
    async spawn(command, onChunk, opts: ExecOptions = {}): Promise<ProcessHandle> {
      const ctrl = new AbortController();
      // No timeout: it runs until it exits or is killed, which closes the stream.
      const exit = streamExec(creds, { command, cwd: opts.cwd, timeoutMs: 0, env: opts.env }, onChunk, ctrl.signal).then(
        (r) => r.code,
        () => 143,
      );
      return { exit, kill: () => ctrl.abort() };
    },
    killActive() {
      active?.abort();
      active = null;
    },
    onServerReady() {},
    onPort() {},
    async openShell(onData) {
      return lineShell(ws, info, onData);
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
 * A terminal without a pseudo-terminal: the runner has no dependencies, so it
 * cannot open one. Lines are edited here (echo, backspace, Ctrl+C) and each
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

