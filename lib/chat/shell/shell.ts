/**
 * Chat's terminal: bash on a copy of the chat's files.
 *
 * There is no process behind it. The shell is a program of its own
 * (`just-bash`, a megabyte, fetched when the terminal is opened) over files in
 * memory, which are brought up to date before every command and kept in the
 * chat after it. Nothing in it can reach the network or the computer. `python`
 * is the chat's own, the one Atlas uses, so what one of them loaded the other
 * has as well.
 */
import type { Bash, CustomCommand } from "just-bash/browser";
import type { ExecFile, ExecRuntime } from "@/lib/chat/exec/runtime";
import type { ChatFile } from "@/lib/chat/files/chat-files";
import { LineEditor } from "@/lib/terminal/line-editor";
import type { ShellSession } from "@/lib/terminal/terminals";
import { pythonCommand } from "./python";

export const HOME = "/home/atlas";

export interface ChatShellPorts {
  /** The chat's files as they are now. */
  list: () => Promise<ChatFile[]>;
  keep: (file: ExecFile) => Promise<void>;
  remove: (path: string) => Promise<void>;
  python: () => Promise<ExecRuntime>;
  /** After a command changed files. */
  onChanged: () => void;
}

const rel = (path: string) => path.slice(HOME.length + 1);
const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");

/** Not a whole command yet: an open quote, a loop without its end, a text that goes on. */
function goesOn(text: string, exit: number, stderr: string): boolean {
  return exit === 2 && /unexpected EOF|got EOF/i.test(stderr) && !/\n\n$/.test(text);
}
function textGoesOn(text: string): boolean {
  if (/(^|[^\\])(\\\\)*\\$/.test(text)) return true;
  const open = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1/.exec(text);
  return !!open && !new RegExp(`^\\t*${open[2]}$`, "m").test(text.slice(text.indexOf("\n", open.index) + 1 || text.length));
}

/** The files as bytes, unless they are text. */
function asFile(path: string, bytes: Uint8Array): ExecFile {
  if (!bytes.includes(0)) {
    try {
      return { path, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
    } catch {
      /* not text after all */
    }
  }
  return { path, bytes };
}

const same = (a: Uint8Array, b: Uint8Array) => a.byteLength === b.byteLength && a.every((x, i) => x === b[i]);

export class ChatFilesCopy {
  /** What the copy was last given or last gave, and for the chat's own the version it is of. */
  private known = new Map<string, { at?: number; bytes: Uint8Array }>();

  constructor(
    private readonly bash: Bash,
    private readonly ports: Pick<ChatShellPorts, "list" | "keep" | "remove">,
  ) {}

  /** What Atlas or the person changed since, into the copy. */
  async bringIn(): Promise<void> {
    const fs = this.bash.fs;
    const files = await this.ports.list();
    const there = new Set(files.map((f) => f.path));
    for (const path of [...this.known.keys()]) {
      if (there.has(path)) continue;
      this.known.delete(path);
      await fs.rm(`${HOME}/${path}`, { force: true });
    }
    await Promise.all(
      files.map(async (f) => {
        if (this.known.get(f.path)?.at === f.at) return;
        const file = await f.read();
        if (!file) return;
        const bytes = file.bytes ?? (file.blob ? new Uint8Array(await file.blob.arrayBuffer()) : new TextEncoder().encode(file.text ?? ""));
        const to = `${HOME}/${f.path}`;
        await fs.mkdir(to.slice(0, to.lastIndexOf("/")), { recursive: true });
        await fs.writeFile(to, bytes);
        this.known.set(f.path, { at: f.at, bytes });
      }),
    );
  }

  /** What a command changed, into the chat. Says what could not be kept. */
  async takeOut(): Promise<{ changed: boolean; lost: string[] }> {
    const fs = this.bash.fs;
    const now = new Map<string, Uint8Array>();
    for (const path of fs.getAllPaths()) {
      if (path.startsWith(`${HOME}/`) && !rel(path).split("/").some((p) => p.startsWith(".")) && (await fs.stat(path)).isFile) now.set(rel(path), await fs.readFileBuffer(path));
    }
    const lost: string[] = [];
    let changed = false;
    for (const [path, bytes] of now) {
      const was = this.known.get(path);
      if (was && (was.bytes === bytes || same(was.bytes, bytes))) continue;
      changed = true;
      this.known.set(path, { bytes: bytes.slice() });
      await this.ports.keep(asFile(path, bytes)).catch((e: Error) => lost.push(`${path} is only in this terminal: ${e.message}`));
    }
    for (const path of [...this.known.keys()]) {
      if (now.has(path)) continue;
      changed = true;
      this.known.delete(path);
      await this.ports.remove(path);
    }
    // The versions they have now, so that they are not brought in again.
    if (changed) for (const f of await this.ports.list()) if (this.known.has(f.path)) this.known.get(f.path)!.at = f.at;
    return { changed, lost };
  }
}

export async function openChatShell(ports: ChatShellPorts, onData: (data: string) => void, size: { cols: number }): Promise<ShellSession> {
  const { Bash, defineCommand } = await import("just-bash/browser");
  let cwd = HOME;
  let env: Record<string, string> | undefined;
  /** A single `python …` prints as it goes. In a pipe its output belongs to the next command. */
  let live: ((text: string) => void) | null = null;
  const python = pythonCommand({ runtime: ports.python, home: HOME, live: () => live });
  const bash: Bash = new Bash({
    cwd: HOME,
    env: { HOME, USER: "atlas", TERM: "xterm-256color", LANG: "en_US.UTF-8" },
    customCommands: [...["python", "python3"].map((n) => defineCommand(n, python.run)), ...["pip", "pip3"].map((n) => defineCommand(n, python.pip))] as CustomCommand[],
    // It is the person's own terminal, and Ctrl+C ends what takes too long.
    executionLimits: { maxCommandCount: 1_000_000, maxLoopIterations: 1_000_000 },
  });
  const copy = new ChatFilesCopy(bash, ports);
  await copy.bringIn();

  const editor = new LineEditor({
    write: onData,
    prompt: () => `\x1b[38;5;208m${cwd === HOME ? "files" : cwd.startsWith(`${HOME}/`) ? `files/${rel(cwd)}` : cwd}\x1b[0m $ `,
    async run(text, signal) {
      if (textGoesOn(text)) return "more";
      if (/^\s*clear\s*$/.test(text)) return onData("\x1b[2J\x1b[3J\x1b[H");
      await copy.bringIn();
      live = /^\s*(python3?|pip3?)\b[^|;&<>]*$/.test(text) ? (t) => onData(crlf(t)) : null;
      const r = await bash.exec(text, { cwd, signal, ...(env && { env, replaceEnv: true }) });
      if (goesOn(text, r.exitCode, r.stderr)) return "more";
      if (r.env) {
        env = r.env;
        cwd = r.env.PWD || cwd;
      }
      const said = r.stdout + (signal.aborted ? "" : r.stderr);
      if (said) onData(crlf(said) + (/\n$/.test(said) ? "" : "\r\n"));
      const { changed, lost } = await copy.takeOut();
      if (lost.length) onData(crlf(`\x1b[31m${lost.join("\n")}\x1b[0m\n`));
      if (changed) ports.onChanged();
    },
    async complete(word, first) {
      const at = word.lastIndexOf("/") + 1;
      const dir = bash.fs.resolvePath(cwd, word.slice(0, at).replace(/^~(?=\/|$)/, HOME) || ".");
      const names = await bash.fs.readdir(dir).catch(() => [] as string[]);
      const files = await Promise.all(
        names.filter((n) => n.startsWith(word.slice(at)) && (word.slice(at) || !n.startsWith("."))).map(async (n) => word.slice(0, at) + n + ((await bash.fs.stat(`${dir}/${n}`)).isDirectory ? "/" : "")),
      );
      const commands = first && !at ? (await bash.fs.readdir("/usr/bin").catch(() => [] as string[])).filter((c) => word && c.startsWith(word)) : [];
      return [...new Set([...files, ...commands])].sort();
    },
  });
  editor.resize(size.cols);
  onData("\x1b[2mThe files of this chat. bash and python work here, without a network.\x1b[0m\r\n");
  editor.begin();

  let ended!: (code: number) => void;
  const exit = new Promise<number>((r) => (ended = r));
  return {
    write: (d) => editor.input(d),
    resize: (cols) => editor.resize(cols),
    kill: () => {
      editor.stop();
      ended(0);
    },
    exit,
  };
}
