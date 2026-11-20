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
import type { ExecOptions, ExecResult, ProcessHandle, Workspace } from "../workspace";

export type SaveChanges = (changes: Record<string, FileContent | null>) => Promise<void>;

export interface PersistedWorkspace extends Workspace {
  /** Push pending writes to storage now. */
  flush(): Promise<void>;
  /** Compare the workspace with what was persisted, and save the difference. */
  reconcile(): Promise<string[]>;
  /** Called after any change reaches storage, with the changed paths. */
  onPersisted(cb: (paths: string[]) => void): void;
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
  const listeners: ((paths: string[]) => void)[] = [];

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

  const reconcile = async (): Promise<string[]> => {
    const listed = await inner.listFiles();
    const seen = new Set<string>();
    const changed: string[] = [];
    for (const { path } of listed) {
      seen.add(path);
      let content: FileContent;
      try {
        content = await inner.readRaw(path);
      } catch {
        continue;
      }
      if (!same(known.get(path), content)) {
        queue(path, content);
        changed.push(path);
      }
    }
    for (const path of [...known.keys()]) {
      if (!seen.has(path)) {
        queue(path, null);
        changed.push(path);
      }
    }
    if (changed.length) await push();
    return changed;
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
      try {
        return await inner.exec(command, onChunk, timeoutMs, execOpts);
      } finally {
        await reconcile().catch((e) => opts.onError?.(e));
      }
    },
    async spawn(command, onChunk, execOpts): Promise<ProcessHandle> {
      const handle = await inner.spawn(command, onChunk, execOpts);
      void handle.exit.then(() => reconcile().catch((e) => opts.onError?.(e)));
      return handle;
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
