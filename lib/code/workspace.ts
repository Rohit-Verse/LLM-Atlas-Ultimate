"use client";

// The Atlas Code workspace: a browser-side filesystem and runtime the agent
// works in. Two backends behind one interface:
//
//  - WebContainerWorkspace: StackBlitz WebContainer (Node and the jsh shell;
//    npm works). Needs cross-origin isolation (COOP/COEP on /code).
//  - MemoryWorkspace: an in-memory filesystem, used when isolation or browser
//    support is missing, and by the tests. File tools and Python still work;
//    shell commands say they are unavailable instead of pretending.
//
// The workspace holds no project of its own. The store mounts a project's
// files into it with `reset`, and `persistWorkspace` writes every change back
// to the project's storage.
//
// Everything is capped defensively: tool results feed straight back into the
// model's context.

import { STRICT_ONLY } from "@/lib/nav/document-routes";
import { inSkippedDir, isTextPath, SKIP_DIRS, type FileContent } from "./project/files";

export { isTextPath } from "./project/files";

export interface FileEntry {
  path: string;
  size: number;
  /** When it last changed, where the runtime says. */
  mtime?: number;
}

/** A file a command created, changed or deleted. Undefined contents are not known. */
export interface FileDelta {
  path: string;
  /** null: it did not exist. */
  before?: FileContent | null;
  /** null: it is gone. */
  after?: FileContent | null;
}

export interface ExecResult {
  code: number;
  output: string;
  timedOut?: boolean;
  /** What it changed on disk, where the workspace keeps track. */
  changed?: FileDelta[];
}

export interface ExecOptions {
  /** Project-relative directory to run in. */
  cwd?: string;
  env?: Record<string, string>;
}

/** A process left running: a dev server, a watcher, a long build. */
export interface ProcessHandle {
  /** Resolves with the exit code, once anything it changed has been saved. */
  exit: Promise<number>;
  kill(): void;
  /** What it changed on disk. Known once it has exited. */
  changed?(): FileDelta[];
}

/** An interactive shell on a pseudo-terminal: what the user types into. */
export interface ShellSession {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  exit: Promise<number>;
}

export interface Workspace {
  readonly kind: "webcontainer" | "memory" | "local";
  listFiles(): Promise<FileEntry[]>;
  /** A text file. Refuses a binary one. */
  readFile(path: string): Promise<string>;
  /** Any file: text as a string, anything else as bytes. */
  readRaw(path: string): Promise<FileContent>;
  writeFile(path: string, content: FileContent): Promise<void>;
  deleteFile(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Replace the whole filesystem with these files. */
  reset(files: Record<string, FileContent>): Promise<void>;
  /** Run a shell command (jsh) to completion. `onChunk` receives live output. */
  exec(
    command: string,
    onChunk?: (text: string) => void,
    timeoutMs?: number,
    opts?: ExecOptions,
  ): Promise<ExecResult>;
  /** Start a command and return at once; it keeps running until it exits or is killed. */
  spawn(command: string, onChunk: (text: string) => void, opts?: ExecOptions): Promise<ProcessHandle>;
  /** Kill the foreground exec, if any. */
  killActive(): void;
  /** Dev servers coming up inside the workspace. No-op without a runtime. */
  onServerReady(cb: (port: number, url: string) => void): void;
  /** Ports opening and closing. No-op without a runtime. */
  onPort(cb: (port: number, type: "open" | "close", url: string) => void): void;
  /**
   * Start an interactive shell. Output is raw terminal data (ANSI kept) for a
   * terminal emulator. Null when there is no runtime.
   */
  openShell(onData: (data: string) => void, size: { cols: number; rows: number }): Promise<ShellSession | null>;
}

export const MAX_FILE_BYTES = 2_000_000;

/** ANSI escape and cursor-control stripper for shell output. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
}

function sizeOf(c: FileContent): number {
  return typeof c === "string" ? c.length : c.byteLength;
}

function checkSize(path: string, content: FileContent) {
  const n = sizeOf(content);
  if (n > MAX_FILE_BYTES) throw new Error(`${path} is too large (${n} bytes, max ${MAX_FILE_BYTES})`);
}

// ── WebContainer backend ─────────────────────────────────────────────────────

type WC = import("@webcontainer/api").WebContainer;

/** Flat {path: content} → WebContainer's nested FileSystemTree. */
function toFsTree(files: Record<string, FileContent>): Record<string, unknown> {
  const root: Record<string, any> = {};
  for (const [path, contents] of Object.entries(files)) {
    const parts = path.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      node[parts[i]] ??= { directory: {} };
      node = node[parts[i]].directory;
    }
    node[parts[parts.length - 1]] = { file: { contents } };
  }
  return root;
}

class WebContainerWorkspace implements Workspace {
  readonly kind = "webcontainer" as const;
  private active: { kill: () => void } | null = null;

  constructor(private wc: WC) {}

  async listFiles(): Promise<FileEntry[]> {
    const out: FileEntry[] = [];
    const walk = async (dir: string) => {
      const entries = await this.wc.fs.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = dir === "/" ? `/${e.name}` : `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) await walk(full);
        } else {
          let size = 0;
          try {
            size = (await this.wc.fs.readFile(full)).byteLength;
          } catch {
            /* unreadable: listed with size 0 */
          }
          out.push({ path: full.slice(1), size });
        }
      }
    };
    await walk("/");
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async readFile(path: string): Promise<string> {
    if (!isTextPath(path)) throw new Error(`${path} is a binary file`);
    return this.wc.fs.readFile(`/${path}`, "utf-8");
  }

  async readRaw(path: string): Promise<FileContent> {
    if (isTextPath(path)) return this.wc.fs.readFile(`/${path}`, "utf-8");
    return this.wc.fs.readFile(`/${path}`);
  }

  async writeFile(path: string, content: FileContent): Promise<void> {
    checkSize(path, content);
    const dir = path.split("/").slice(0, -1).join("/");
    if (dir) await this.wc.fs.mkdir(`/${dir}`, { recursive: true });
    await this.wc.fs.writeFile(`/${path}`, content);
  }

  async deleteFile(path: string): Promise<void> {
    await this.wc.fs.rm(`/${path}`);
  }

  async exists(path: string): Promise<boolean> {
    try {
      await this.wc.fs.readFile(`/${path}`);
      return true;
    } catch {
      return false;
    }
  }

  async reset(files: Record<string, FileContent>): Promise<void> {
    for (const name of await this.wc.fs.readdir("/")) {
      await this.wc.fs.rm(`/${name}`, { recursive: true, force: true }).catch(() => {});
    }
    await this.wc.mount(toFsTree(files) as never);
  }

  private spawnOptions(opts: ExecOptions) {
    return { ...(opts.cwd ? { cwd: `/${opts.cwd}` } : {}), ...(opts.env ? { env: opts.env } : {}) };
  }

  private pipe(proc: { output: ReadableStream<string> }, sink: (s: string) => void) {
    proc.output
      .pipeTo(new WritableStream<string>({ write: (data) => sink(stripAnsi(data)) }))
      .catch(() => {});
  }

  async exec(
    command: string,
    onChunk?: (text: string) => void,
    timeoutMs = 60_000,
    opts: ExecOptions = {},
  ): Promise<ExecResult> {
    const proc = await this.wc.spawn("jsh", ["-c", command], this.spawnOptions(opts));
    let output = "";
    let timedOut = false;
    this.active = { kill: () => proc.kill() };
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeoutMs);
    this.pipe(proc, (s) => {
      output += s;
      onChunk?.(s);
    });
    const code = await proc.exit;
    clearTimeout(timer);
    this.active = null;
    return { code, output, timedOut };
  }

  async spawn(command: string, onChunk: (text: string) => void, opts: ExecOptions = {}): Promise<ProcessHandle> {
    const proc = await this.wc.spawn("jsh", ["-c", command], this.spawnOptions(opts));
    this.pipe(proc, onChunk);
    return { exit: proc.exit, kill: () => proc.kill() };
  }

  killActive() {
    this.active?.kill();
    this.active = null;
  }

  onServerReady(cb: (port: number, url: string) => void) {
    this.wc.on("server-ready", (port, url) => cb(port, url));
  }

  onPort(cb: (port: number, type: "open" | "close", url: string) => void) {
    this.wc.on("port", (port, type, url) => cb(port, type, url));
  }

  async openShell(onData: (data: string) => void, size: { cols: number; rows: number }): Promise<ShellSession> {
    const proc = await this.wc.spawn("jsh", { terminal: size });
    proc.output.pipeTo(new WritableStream<string>({ write: (d) => onData(d) })).catch(() => {});
    const input = proc.input.getWriter();
    return {
      write: (data) => void input.write(data).catch(() => {}),
      resize: (cols, rows) => proc.resize({ cols, rows }),
      kill: () => proc.kill(),
      exit: proc.exit,
    };
  }
}

// ── In-memory backend ────────────────────────────────────────────────────────

/** A workspace with no runtime behind it: the fallback, and what tests run on. */
export function createMemoryWorkspace(files: Record<string, FileContent> = {}): Workspace {
  return new MemoryWorkspace(files);
}

const NO_SHELL = "Commands cannot run here: Node could not start in this browser. The file tools and run_python still work.";

class MemoryWorkspace implements Workspace {
  readonly kind = "memory" as const;
  private files: Map<string, FileContent>;

  constructor(files: Record<string, FileContent>) {
    this.files = new Map(Object.entries(files));
  }

  async listFiles(): Promise<FileEntry[]> {
    return [...this.files.entries()]
      .filter(([path]) => !inSkippedDir(path))
      .map(([path, c]) => ({ path, size: sizeOf(c) }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  async readFile(path: string): Promise<string> {
    const f = this.files.get(path);
    if (f === undefined) throw new Error(`ENOENT: ${path} does not exist`);
    if (typeof f !== "string") throw new Error(`${path} is a binary file`);
    return f;
  }

  async readRaw(path: string): Promise<FileContent> {
    const f = this.files.get(path);
    if (f === undefined) throw new Error(`ENOENT: ${path} does not exist`);
    return f;
  }

  async writeFile(path: string, content: FileContent): Promise<void> {
    checkSize(path, content);
    this.files.set(path, content);
  }

  async deleteFile(path: string): Promise<void> {
    if (!this.files.delete(path)) throw new Error(`ENOENT: ${path} does not exist`);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }

  async reset(files: Record<string, FileContent>): Promise<void> {
    this.files = new Map(Object.entries(files));
  }

  /** Every file, to move them somewhere else. */
  all(): Record<string, FileContent> {
    return Object.fromEntries(this.files);
  }

  async exec(): Promise<ExecResult> {
    return { code: 127, output: NO_SHELL };
  }

  async spawn(_command: string, onChunk: (text: string) => void): Promise<ProcessHandle> {
    onChunk(NO_SHELL + "\n");
    return { exit: Promise.resolve(127), kill() {} };
  }

  killActive() {}

  onServerReady() {}

  onPort() {}

  async openShell(): Promise<null> {
    return null;
  }
}

// ── The browser workspace ────────────────────────────────────────────────────

/** Whether commands can run: Node is on its way, up, or not coming. */
export type RuntimeState = "starting" | "ready" | "failed";

/** How long a command waits for Node before it is told there is none. */
export const RUNTIME_WAIT_MS = 120_000;

export interface BrowserWorkspace extends Workspace {
  readonly runtime: RuntimeState;
  /** Called on every change of `runtime`. */
  onRuntime(cb: (state: RuntimeState) => void): void;
}

/**
 * Files at once, commands when Node is up.
 *
 * Node is several megabytes from another site, and on a slow line it takes
 * longer than anyone should sit and wait for. Reading and writing files does
 * not need it. So a task starts on files held in memory, they move into the
 * runtime the moment it is up, and only a command ever waits. A runtime that
 * comes after the wait is over is still taken.
 */
export function createBrowserWorkspace(boot: () => Promise<Workspace>, waitMs = RUNTIME_WAIT_MS): BrowserWorkspace {
  const files = new MemoryWorkspace({});
  const began = Date.now();
  let live: Workspace | null = null;
  let state: RuntimeState = "starting";
  /** What changes while the files are being copied across. */
  let missed: { path: string; content: FileContent | null }[] | null = null;
  /** A reset replaces everything, so a copy under way starts over. */
  let epoch = 0;
  const watchers: ((s: RuntimeState) => void)[] = [];
  const onServer: ((port: number, url: string) => void)[] = [];
  const onPort: ((port: number, type: "open" | "close", url: string) => void)[] = [];
  /** Commands waiting for Node, so Stop can let them go. */
  const waiting = new Set<() => void>();

  const node = () => live;
  const become = (s: RuntimeState) => {
    if (s === state) return;
    state = s;
    for (const w of watchers) w(s);
  };

  const move = async (runtime: Workspace) => {
    for (const cb of onServer) runtime.onServerReady(cb);
    for (const cb of onPort) runtime.onPort(cb);
    for (let at = -1; at !== epoch; ) {
      at = epoch;
      missed = [];
      await runtime.reset(files.all());
      while (at === epoch && missed.length) {
        const { path, content } = missed.shift()!;
        if (content === null) await runtime.deleteFile(path).catch(() => {});
        else await runtime.writeFile(path, content);
      }
    }
    // In one step, so no write falls between the two.
    missed = null;
    live = runtime;
    become("ready");
  };

  const up = Promise.resolve()
    .then(boot)
    .then(move)
    .catch((e) => {
      console.warn("[code] Node did not start", e);
      become("failed");
    });

  const runtime = async (stoppable = false): Promise<Workspace | "failed" | "stopped"> => {
    if (state === "starting") {
      let stop = () => {};
      let timer: ReturnType<typeof setTimeout> | undefined;
      const first = await Promise.race([
        up.then(() => "up" as const),
        new Promise<"stopped">((resolve) => {
          stop = () => resolve("stopped");
          if (stoppable) waiting.add(stop);
        }),
        new Promise<"late">((resolve) => {
          timer = setTimeout(() => resolve("late"), Math.max(0, waitMs - (Date.now() - began)));
        }),
      ]);
      clearTimeout(timer);
      waiting.delete(stop);
      if (first === "stopped") return "stopped";
      if (first === "late") become("failed");
    }
    return node() ?? "failed";
  };

  return {
    get kind() {
      return state === "failed" ? ("memory" as const) : ("webcontainer" as const);
    },
    get runtime() {
      return state;
    },
    onRuntime: (cb) => void watchers.push(cb),
    listFiles: () => (live ?? files).listFiles(),
    readFile: (p) => (live ?? files).readFile(p),
    readRaw: (p) => (live ?? files).readRaw(p),
    exists: (p) => (live ?? files).exists(p),
    async writeFile(path, content) {
      if (live) return live.writeFile(path, content);
      checkSize(path, content);
      missed?.push({ path, content });
      return files.writeFile(path, content);
    },
    async deleteFile(path) {
      if (live) return live.deleteFile(path);
      missed?.push({ path, content: null });
      return files.deleteFile(path);
    },
    async reset(next) {
      if (live) return live.reset(next);
      epoch += 1;
      return files.reset(next);
    },
    async exec(command, onChunk, timeoutMs, opts) {
      if (state === "starting") onChunk?.("Waiting for Node to start. The first time can take a minute.\n");
      const rt = await runtime(true);
      if (rt === "stopped") return { code: 130, output: "Stopped before it could run." };
      return rt === "failed" ? files.exec() : rt.exec(command, onChunk, timeoutMs, opts);
    },
    async spawn(command, onChunk, opts) {
      const rt = await runtime();
      return typeof rt === "string" ? files.spawn(command, onChunk) : rt.spawn(command, onChunk, opts);
    },
    killActive() {
      for (const stop of [...waiting]) stop();
      live?.killActive();
    },
    onServerReady(cb) {
      onServer.push(cb);
      live?.onServerReady(cb);
    },
    onPort(cb) {
      onPort.push(cb);
      live?.onPort(cb);
    },
    async openShell(onData, size) {
      const rt = await runtime();
      return typeof rt === "string" ? null : rt.openShell(onData, size);
    },
  };
}

declare global {
  // Survives HMR and strict-mode double effects: WebContainer.boot() may only
  // be called once per page.
  // eslint-disable-next-line no-var
  var __atlasNode: BrowserWorkspace | undefined;
}

/** Without a word from it after this long, the page Node comes from is asked for again. */
const ASK_AGAIN_MS = [20_000, 50_000];

/**
 * Node comes from another site, in a frame. When that one request is lost
 * nobody says so and nobody tries again: every command then waits two minutes
 * for nothing.
 */
async function patiently<T>(boot: () => Promise<T>): Promise<T> {
  const from = "https://stackblitz.com";
  let came = false;
  const hear = (e: MessageEvent) => {
    if (e.origin === from && (e.data as { type?: string } | null)?.type === "init") came = true;
  };
  window.addEventListener("message", hear);
  const timers = ASK_AGAIN_MS.map((ms) =>
    setTimeout(() => {
      const frame = document.querySelector<HTMLIFrameElement>(`iframe[src^="${from}/headless"]`);
      if (!came && frame) frame.src = `${frame.src}`;
    }, ms),
  );
  try {
    return await boot();
  } finally {
    timers.forEach(clearTimeout);
    window.removeEventListener("message", hear);
  }
}

/** The page's workspace. It starts empty; mount a project with `reset`. */
export function getWorkspace(): BrowserWorkspace {
  return (globalThis.__atlasNode ??= createBrowserWorkspace(async () => {
    if (!crossOriginIsolated) throw new Error("this page is not cross-origin isolated");
    const { WebContainer } = await import("@webcontainer/api");
    const wc = await patiently(() => WebContainer.boot({ coep: STRICT_ONLY.test(navigator.userAgent) ? "require-corp" : "credentialless" }));
    // Every page its servers send can then be looked at and used by Atlas, and picked from by the person.
    void import("@/lib/browser/bridge/script").then(({ serverScript }) => wc.setPreviewScript(serverScript(window.location.origin))).catch(() => {});
    return new WebContainerWorkspace(wc);
  }));
}
