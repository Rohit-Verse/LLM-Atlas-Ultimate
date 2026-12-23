/**
 * Write-through from a workspace to its project's storage.
 *
 * Every file the agent or the editor writes is persisted as it is written. A
 * shell command can change files too (a formatter, a generator, `npm init`),
 * and nothing tells the host which ones, so after each command the workspace
 * is compared with what was last persisted and the difference is saved.
 *
 * Writes are batched on a short timer, so a burst of edits is one transaction,
 * and `flush()` forces the batch out before anything that must see it
 * (a checkpoint, an export, leaving the page).
 *
 * Pure apart from the injected `save`, so it is tested without IndexedDB.
 */

import { inSkippedDir, type FileContent } from "./files";
import type { ExecOptions, ExecResult, FileDelta, FileEntry, ProcessHandle, Workspace } from "../workspace";
import { onlyLooks } from "../tools/commands";

export type SaveChanges = (changes: Record<string, FileContent | null>) => Promise<void>;

export interface PersistedWorkspace extends Workspace {
  /** Push pending writes to storage now. */
  flush(): Promise<void>;
  /** Compare the workspace with what was persisted, and save the difference. */
  reconcile(): Promise<FileDelta[]>;
  /** Called after any change reaches storage, with the changed paths (null: unknown, re-read everything). */
  onPersisted(cb: (paths: string[] | null) => void): void;
}

/**
 * A workspace whose own storage is the source of truth (a folder on the
 * user's computer): nothing to copy, but the same change notices, so the tree
 * and the editor follow along.
 */
export function directWorkspace(inner: Workspace): PersistedWorkspace {
  const listeners: ((paths: string[] | null) => void)[] = [];
  const notify = (paths: string[] | null) => listeners.forEach((l) => l(paths));
  const listed = async () => new Map((await inner.listFiles().catch(() => [] as FileEntry[])).map((f) => [f.path, f]));
  /** Which files a command touched, told by size and time: nobody keeps their contents. */
  const watching = async (command: string) => {
    if (onlyLooks(command)) return async () => [] as FileDelta[];
    const before = await listed();
    return async () => {
      const after = await listed();
      const out: FileDelta[] = [];
      for (const [path, f] of after) {
        const was = before.get(path);
        if (!was) out.push({ path, before: null });
        else if (was.size !== f.size || was.mtime !== f.mtime) out.push({ path });
      }
      for (const path of before.keys()) if (!after.has(path)) out.push({ path, after: null });
      if (out.length) notify(out.map((d) => d.path));
      return out;
    };
  };
  return Object.assign(Object.create(inner) as Workspace, inner, {
    async writeFile(path: string, content: FileContent) {
      await inner.writeFile(path, content);
      notify([path]);
    },
    async deleteFile(path: string) {
      await inner.deleteFile(path);
      notify([path]);
    },
    async exec(command: string, onChunk?: (t: string) => void, timeoutMs?: number, execOpts?: ExecOptions): Promise<ExecResult> {
      const settle = await watching(command);
      const res = await inner.exec(command, onChunk, timeoutMs, execOpts);
      return { ...res, changed: await settle() };
    },
    async spawn(command: string, onChunk: (t: string) => void, execOpts?: ExecOptions): Promise<ProcessHandle> {
      const settle = await watching(command);
      const handle = await inner.spawn(command, onChunk, execOpts);
      let changed: FileDelta[] = [];
      const exit = handle.exit.then(async (code) => {
        changed = await settle();
        return code;
      });
      return { exit, kill: () => handle.kill(), changed: () => changed };
    },
    flush: async () => {},
    reconcile: async () => {
      notify(null);
      return [] as FileDelta[];
    },
    onPersisted(cb: (paths: string[] | null) => void) {
      listeners.push(cb);
    },
  }) as PersistedWorkspace;
}

function same(a: FileContent | undefined, b: FileContent): boolean {
  if (a === undefined) return false;
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function persistWorkspace(
  inner: Workspace,
  initial: Record<string, FileContent>,
  save: SaveChanges,
  opts: { delayMs?: number; onError?: (e: unknown) => void } = {},
): PersistedWorkspace {
  const delay = opts.delayMs ?? 150;
  /** What storage holds, as far as this tab knows. */
  const known = new Map<string, FileContent>(Object.entries(initial));
  let pending: Record<string, FileContent | null> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();
  const listeners: ((paths: string[] | null) => void)[] = [];

  const push = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const batch = pending;
    pending = {};
    const paths = Object.keys(batch);
    if (paths.length === 0) return chain;
    chain = chain
      .then(() => save(batch))
      .then(() => listeners.forEach((l) => l(paths)))
      .catch((e) => opts.onError?.(e));
    return chain;
  };

  const queue = (path: string, content: FileContent | null) => {
    if (inSkippedDir(path)) return;
    if (content === null) known.delete(path);
    else known.set(path, content);
    pending[path] = content;
    if (!timer) timer = setTimeout(() => void push(), delay);
  };

  const reconcile = async (): Promise<FileDelta[]> => {
    const listed = await inner.listFiles();
    const seen = new Set<string>();
    const changed: FileDelta[] = [];
    for (const { path } of listed) {
      seen.add(path);
      let content: FileContent;
      try {
        content = await inner.readRaw(path);
      } catch {
        continue;
      }
      const before = known.get(path);
      if (!same(before, content)) {
        queue(path, content);
        changed.push({ path, before: before ?? null, after: content });
      }
    }
    for (const path of [...known.keys()]) {
      if (!seen.has(path)) {
        changed.push({ path, before: known.get(path) ?? null, after: null });
        queue(path, null);
      }
    }
    if (changed.length) await push();
    return changed;
  };

  /** After a command: save what it changed. One that only looks cannot have changed anything. */
  const settle = async (command: string): Promise<FileDelta[]> => {
    if (onlyLooks(command)) return [];
    try {
      return await reconcile();
    } catch (e) {
      opts.onError?.(e);
      return [];
    }
  };

  return {
    get kind() {
      return inner.kind;
    },
    listFiles: () => inner.listFiles(),
    readFile: (p) => inner.readFile(p),
    readRaw: (p) => inner.readRaw(p),
    exists: (p) => inner.exists(p),
    async writeFile(path, content) {
      await inner.writeFile(path, content);
      queue(path, content);
    },
    async deleteFile(path) {
      await inner.deleteFile(path);
      queue(path, null);
    },
    async reset(files) {
      await inner.reset(files);
      const next: Record<string, FileContent | null> = {};
      for (const p of known.keys()) if (!(p in files)) next[p] = null;
      for (const [p, c] of Object.entries(files)) if (!same(known.get(p), c)) next[p] = c;
      for (const [p, c] of Object.entries(next)) queue(p, c);
      await push();
    },
    async exec(command, onChunk, timeoutMs, execOpts?: ExecOptions): Promise<ExecResult> {
      let changed: FileDelta[] = [];
      try {
        const res = await inner.exec(command, onChunk, timeoutMs, execOpts);
        changed = await settle(command);
        return { ...res, changed };
      } catch (e) {
        await settle(command);
        throw e;
      }
    },
    async spawn(command, onChunk, execOpts): Promise<ProcessHandle> {
      const handle = await inner.spawn(command, onChunk, execOpts);
      let changed: FileDelta[] = [];
      const exit = handle.exit.then(async (code) => {
        changed = await settle(command);
        return code;
      });
      return { exit, kill: () => handle.kill(), changed: () => changed };
    },
    killActive: () => inner.killActive(),
    onServerReady: (cb) => inner.onServerReady(cb),
    onPort: (cb) => inner.onPort(cb),
    openShell: (onData, size) => inner.openShell(onData, size),
    flush: push,
    reconcile,
    onPersisted(cb) {
      listeners.push(cb);
    },
  };
}
