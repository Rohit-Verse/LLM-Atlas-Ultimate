/**
 * Checkpoints and rewind, as pure decisions the store carries out.
 *
 * A checkpoint is taken at the start of every user turn: the project's files
 * as they were, and how far the conversation had got. Rewinding can put back
 * the code, the conversation, or both.
 */

import type { FileContent } from "./files";
import type { StoredCheckpoint } from "./repo";

/** Most bytes one checkpoint holds; files past it are listed but not captured. */
export const MAX_CHECKPOINT_BYTES = 25_000_000;

export function captureCheckpoint(input: {
  id: string;
  projectId: string;
  sessionId: string | null;
  turnId: string | null;
  label: string;
  files: Record<string, FileContent>;
  historyLength: number | null;
  ts?: number;
}): StoredCheckpoint {
  const files: Record<string, FileContent> = {};
  let used = 0;
  // Small files first, so one huge asset cannot crowd out the source.
  const entries = Object.entries(input.files).sort((a, b) => size(a[1]) - size(b[1]));
  for (const [path, content] of entries) {
    const n = size(content);
    if (used + n > MAX_CHECKPOINT_BYTES) continue;
    files[path] = content;
    used += n;
  }
  return {
    id: input.id,
    projectId: input.projectId,
    sessionId: input.sessionId,
    turnId: input.turnId,
    label: input.label.slice(0, 80) || "checkpoint",
    ts: input.ts ?? Date.now(),
    files,
    paths: Object.keys(input.files).sort(),
    historyLength: input.historyLength,
  };
}

function size(c: FileContent): number {
  return typeof c === "string" ? c.length : c.byteLength;
}

function same(a: FileContent | undefined, b: FileContent): boolean {
  if (a === undefined) return false;
  if (typeof a === "string" || typeof b === "string") return a === b;
  return a.byteLength === b.byteLength && a.every((x, i) => x === b[i]);
}

export interface RestorePlan {
  write: Record<string, FileContent>;
  remove: string[];
  /** Files the checkpoint knew of but could not hold; left exactly as they are. */
  untouched: string[];
}

/**
 * What to write and delete to get back to a checkpoint.
 *
 * A file is deleted only if it did not exist when the checkpoint was taken.
 * The old restore deleted every file missing from the snapshot, and the
 * snapshot skipped large and binary files, so restoring wiped them.
 */
export function planRestore(current: Record<string, FileContent>, cp: StoredCheckpoint): RestorePlan {
  const known = new Set(cp.paths);
  const write: Record<string, FileContent> = {};
  for (const [path, content] of Object.entries(cp.files)) {
    if (!same(current[path], content)) write[path] = content;
  }
  const remove = Object.keys(current).filter((p) => !known.has(p));
  const untouched = cp.paths.filter((p) => !(p in cp.files));
  return { write, remove, untouched };
}

/**
 * The conversation as it was before a turn: the visible timeline cut at the
 * turn's own message, and the model history cut to its recorded length.
 */
export function rewindConversation<E extends { id: string }, M>(
  trace: readonly E[],
  history: readonly M[],
  turnId: string,
  historyLength: number | null,
): { trace: E[]; history: M[] } | null {
  const at = trace.findIndex((e) => e.id === turnId);
  if (at < 0 || historyLength == null) return null;
  return { trace: trace.slice(0, at), history: history.slice(0, Math.min(historyLength, history.length)) };
}

/**
 * A checkpoint for a folder on the user's computer, made from the turn's own
 * edits: what each changed file held before, and which files are new.
 */
export function capturePartialCheckpoint(input: {
  id: string;
  projectId: string;
  sessionId: string | null;
  turnId: string | null;
  label: string;
  historyLength: number | null;
  changes: { path: string; before: string | null }[];
  ts?: number;
}): StoredCheckpoint | null {
  if (!input.changes.length) return null;
  const files: Record<string, FileContent> = {};
  const created: string[] = [];
  for (const c of input.changes) {
    if (c.before === null) created.push(c.path);
    else files[c.path] = c.before;
  }
  return {
    id: input.id,
    projectId: input.projectId,
    sessionId: input.sessionId,
    turnId: input.turnId,
    label: input.label.slice(0, 80) || "checkpoint",
    ts: input.ts ?? Date.now(),
    files,
    paths: Object.keys(files),
    historyLength: input.historyLength,
    partial: { created },
  };
}

/**
 * Undo partial checkpoints back to and including `target`, newest first, so
 * a file changed in several turns ends up as it was before the oldest.
 */
export function planPartialRestore(newestFirst: StoredCheckpoint[], target: StoredCheckpoint): RestorePlan {
  const write: Record<string, FileContent> = {};
  const remove = new Set<string>();
  for (const cp of newestFirst) {
    if (cp.ts < target.ts || !cp.partial) continue;
    for (const [path, content] of Object.entries(cp.files)) {
      write[path] = content;
      remove.delete(path);
    }
    for (const path of cp.partial.created) {
      delete write[path];
      remove.add(path);
    }
    if (cp.id === target.id) break;
  }
  return { write, remove: [...remove], untouched: [] };
}
