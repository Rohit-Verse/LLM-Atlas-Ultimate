/**
 * Code projects, kept in the browser: the `atlas-code` IndexedDB database.
 *
 * Until now a workspace lived only inside the WebContainer, so every reload
 * wiped it back to the starter files and a session restored a conversation
 * about files that no longer existed. Now every write goes through to here and
 * the workspace is mounted from here at boot.
 *
 * Its own database rather than more stores on `atlas-chat`: that one is pinned
 * at version 12, because bumping it makes a tab still open on the old version
 * block the upgrade and silently fall back to localStorage.
 *
 * Four stores:
 *  - `projects`: one row per project, with counts for the picker.
 *  - `files`: one row per file, keyed `[projectId, path]`, so a write touches
 *    one record instead of re-serialising the project.
 *  - `checkpoints`: the project's files at the start of a turn, for rewind.
 *  - `sessions`: agent conversations, each belonging to one project.
 *
 * Plain promises over IndexedDB, like `lib/chat/idb.ts`, with no wrapper
 * library. Tested with `fake-indexeddb`.
 */

import type { RepoOrigin } from "@/lib/github/push";
import type { FileContent } from "./files";

export const CODE_DB = "atlas-code";
export const CODE_DB_VERSION = 1;
const PROJECTS = "projects";
const FILES = "files";
const CHECKPOINTS = "checkpoints";
const SESSIONS = "sessions";

/** One conversation of a project, without what was said in it. */
export interface TaskMeta {
  id: string;
  projectId: string;
  name: string;
  modelId: string;
  mode: string;
  createdAt: number;
  updatedAt: number;
  /** The chat it was handed over from, and the message there that tells how it went. */
  from?: { chat: string; message: string; title: string };
}

export interface ProjectMeta {
  id: string;
  name: string;
  /** The starter it was made from, or how it was imported. */
  origin: string;
  createdAt: number;
  updatedAt: number;
  /** Last time the workspace was opened, for the picker's order. */
  openedAt: number;
  fileCount: number;
  bytes: number;
  /**
   * A folder on the user's computer, reached through the runner. Its files
   * are not kept in this database: the disk is the source of truth.
   */
  local?: { root: string; runnerUrl: string };
  /**
   * The GitHub repository and commit it was imported from, with a fingerprint
   * of every file as imported. That is what "what changed since GitHub" is
   * measured against, and where a publish goes.
   */
  github?: RepoOrigin;
  /**
   * Its conversations, newest first: kept here so the list beside every page
   * of Code can be read without loading what was said in each of them.
   * Missing on projects from before it was kept; `listProjects` fills it in.
   */
  tasks?: TaskMeta[];
}

export interface StoredFile {
  projectId: string;
  path: string;
  content: FileContent;
  updatedAt: number;
}

export interface StoredCheckpoint {
  id: string;
  projectId: string;
  /** The conversation it belongs to, when it was taken for a turn. */
  sessionId: string | null;
  /** The user turn it precedes: rewinding the conversation cuts here. */
  turnId: string | null;
  label: string;
  ts: number;
  /** Every file it captured. */
  files: Record<string, FileContent>;
  /**
   * Every path that existed, captured or not. Restore deletes only files that
   * are absent from this list — a file left out of `files` because it was too
   * large is still the project's, and the old restore deleted it.
   */
  paths: string[];
  /**
   * How long the session's model history was when the turn began. Rewinding
   * the conversation cuts the history back to this length, and the visible
   * timeline back to the turn's own message.
   */
  historyLength: number | null;
  /**
   * A folder on the user's computer is not copied whole at every turn.
   * Instead the checkpoint holds what the turn's edits replaced: `files` are
   * the contents before, `created` the files the turn made. Restoring one
   * puts those back, which is why a local rewind applies every partial
   * checkpoint newer than its target too.
   */
  partial?: { created: string[] };
}

export interface StoredSession<M = unknown, S = unknown> {
  id: string;
  projectId: string;
  updatedAt: number;
  meta: M;
  state: S;
}

let dbPromise: Promise<IDBDatabase> | null = null;

/** Forget the open handle (tests swap the factory between cases). */
export function resetCodeDb(): void {
  dbPromise = null;
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }
    const req = indexedDB.open(CODE_DB, CODE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(FILES)) {
        const s = db.createObjectStore(FILES, { keyPath: ["projectId", "path"] });
        s.createIndex("byProject", "projectId");
      }
      if (!db.objectStoreNames.contains(CHECKPOINTS)) {
        const s = db.createObjectStore(CHECKPOINTS, { keyPath: "id" });
        s.createIndex("byProject", "projectId");
      }
      if (!db.objectStoreNames.contains(SESSIONS)) {
        const s = db.createObjectStore(SESSIONS, { keyPath: "id" });
        s.createIndex("byProject", "projectId");
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading must not be blocked by this one.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Could not open the code database."));
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error("The code database is blocked by another tab. Close it and reload."));
    };
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: string, mode: IDBTransactionMode) {
  const db = await openDb();
  const tx = db.transaction(name, mode);
  return { tx, s: tx.objectStore(name) };
}

function byteLength(c: FileContent): number {
  return typeof c === "string" ? c.length : c.byteLength;
}

// ── Projects ────────────────────────────────────────────────────────────────

export async function listProjects(): Promise<ProjectMeta[]> {
  const { s } = await store(PROJECTS, "readonly");
  const all = await result(s.getAll() as IDBRequest<ProjectMeta[]>);
  const unread = all.filter((p) => !p.tasks);
  if (unread.length) {
    const db = await openDb();
    const tx = db.transaction([PROJECTS, SESSIONS], "readwrite");
    for (const p of unread) {
      const rows = (await result(tx.objectStore(SESSIONS).index("byProject").getAll(IDBKeyRange.only(p.id)))) as StoredSession<TaskMeta>[];
      p.tasks = rows.map((r) => r.meta).sort(newestFirst);
      tx.objectStore(PROJECTS).put(p);
    }
    await done(tx);
  }
  return all.sort((a, b) => b.openedAt - a.openedAt);
}

const newestFirst = (a: { updatedAt: number }, b: { updatedAt: number }) => b.updatedAt - a.updatedAt;

export async function getProject(id: string): Promise<ProjectMeta | undefined> {
  const { s } = await store(PROJECTS, "readonly");
  return (await result(s.get(id))) as ProjectMeta | undefined;
}

export async function createProject(input: {
  id: string;
  name: string;
  origin: string;
  files: Record<string, FileContent>;
  now?: number;
  local?: ProjectMeta["local"];
  github?: ProjectMeta["github"];
}): Promise<ProjectMeta> {
  const now = input.now ?? Date.now();
  const entries = Object.entries(input.files);
  const meta: ProjectMeta = {
    id: input.id,
    name: input.name.trim() || "Untitled project",
    origin: input.origin,
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    fileCount: entries.length,
    bytes: entries.reduce((n, [, c]) => n + byteLength(c), 0),
    tasks: [],
    ...(input.local ? { local: input.local } : {}),
    ...(input.github ? { github: input.github } : {}),
  };
  const db = await openDb();
  const tx = db.transaction([PROJECTS, FILES], "readwrite");
  tx.objectStore(PROJECTS).put(meta);
  const files = tx.objectStore(FILES);
  for (const [path, content] of entries) {
    files.put({ projectId: meta.id, path, content, updatedAt: now } satisfies StoredFile);
  }
  await done(tx);
  return meta;
}

export async function updateProject(id: string, patch: Partial<Omit<ProjectMeta, "id">>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(PROJECTS, "readwrite");
  const s = tx.objectStore(PROJECTS);
  const cur = (await result(s.get(id))) as ProjectMeta | undefined;
  if (cur) s.put({ ...cur, ...patch, id });
  await done(tx);
}

/** Delete a project with everything that belongs to it. */
export async function deleteProject(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, FILES, CHECKPOINTS, SESSIONS], "readwrite");
  tx.objectStore(PROJECTS).delete(id);
  for (const name of [FILES, CHECKPOINTS, SESSIONS]) {
    const idx = tx.objectStore(name).index("byProject");
    const keys = await result(idx.getAllKeys(IDBKeyRange.only(id)));
    for (const k of keys) tx.objectStore(name).delete(k);
  }
  await done(tx);
}

// ── Files ───────────────────────────────────────────────────────────────────

export async function readProjectFiles(projectId: string): Promise<Record<string, FileContent>> {
  const { s } = await store(FILES, "readonly");
  const rows = (await result(s.index("byProject").getAll(IDBKeyRange.only(projectId)))) as StoredFile[];
  const out: Record<string, FileContent> = {};
  for (const r of rows) out[r.path] = r.content;
  return out;
}

/**
 * Apply writes and deletions in one transaction, and keep the project's counts
 * right. `null` deletes the path.
 */
export async function applyFileChanges(
  projectId: string,
  changes: Record<string, FileContent | null>,
  now = Date.now(),
): Promise<void> {
  const paths = Object.keys(changes);
  if (paths.length === 0) return;
  const db = await openDb();
  const tx = db.transaction([PROJECTS, FILES], "readwrite");
  const files = tx.objectStore(FILES);
  let countDelta = 0;
  let bytesDelta = 0;
  for (const path of paths) {
    const prev = (await result(files.get([projectId, path]))) as StoredFile | undefined;
    const next = changes[path];
    if (next === null) {
      if (prev) {
        files.delete([projectId, path]);
        countDelta--;
        bytesDelta -= byteLength(prev.content);
      }
      continue;
    }
    files.put({ projectId, path, content: next, updatedAt: now } satisfies StoredFile);
    if (!prev) countDelta++;
    bytesDelta += byteLength(next) - (prev ? byteLength(prev.content) : 0);
  }
  const projects = tx.objectStore(PROJECTS);
  const meta = (await result(projects.get(projectId))) as ProjectMeta | undefined;
  if (meta) {
    projects.put({
      ...meta,
      updatedAt: now,
      fileCount: Math.max(0, meta.fileCount + countDelta),
      bytes: Math.max(0, meta.bytes + bytesDelta),
    });
  }
  await done(tx);
}

/** Replace every file of a project (restore, import over). */
export async function replaceProjectFiles(
  projectId: string,
  files: Record<string, FileContent>,
  now = Date.now(),
): Promise<void> {
  const current = await readProjectFiles(projectId);
  const changes: Record<string, FileContent | null> = {};
  for (const p of Object.keys(current)) if (!(p in files)) changes[p] = null;
  for (const [p, c] of Object.entries(files)) changes[p] = c;
  await applyFileChanges(projectId, changes, now);
}

// ── Checkpoints ─────────────────────────────────────────────────────────────

/** Most recent first. */
export async function listCheckpoints(projectId: string): Promise<StoredCheckpoint[]> {
  const { s } = await store(CHECKPOINTS, "readonly");
  const rows = (await result(s.index("byProject").getAll(IDBKeyRange.only(projectId)))) as StoredCheckpoint[];
  return rows.sort((a, b) => b.ts - a.ts);
}

export async function getCheckpoint(id: string): Promise<StoredCheckpoint | undefined> {
  const { s } = await store(CHECKPOINTS, "readonly");
  return (await result(s.get(id))) as StoredCheckpoint | undefined;
}

/** Save one, keeping at most `keep` per project (oldest dropped). */
export async function saveCheckpoint(cp: StoredCheckpoint, keep = 30): Promise<void> {
  const existing = await listCheckpoints(cp.projectId);
  const db = await openDb();
  const tx = db.transaction(CHECKPOINTS, "readwrite");
  const s = tx.objectStore(CHECKPOINTS);
  s.put(cp);
  for (const old of existing.filter((c) => c.id !== cp.id).slice(Math.max(0, keep - 1))) s.delete(old.id);
  await done(tx);
}

export async function deleteCheckpoints(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { tx, s } = await store(CHECKPOINTS, "readwrite");
  for (const id of ids) s.delete(id);
  await done(tx);
}

// ── Sessions ────────────────────────────────────────────────────────────────

export async function listSessions<M>(projectId: string): Promise<StoredSession<M>[]> {
  const { s } = await store(SESSIONS, "readonly");
  const rows = (await result(s.index("byProject").getAll(IDBKeyRange.only(projectId)))) as StoredSession<M>[];
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getSession<M, S>(id: string): Promise<StoredSession<M, S> | undefined> {
  const { s } = await store(SESSIONS, "readonly");
  return (await result(s.get(id))) as StoredSession<M, S> | undefined;
}

export async function saveSession<S>(row: StoredSession<TaskMeta, S>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, SESSIONS], "readwrite");
  tx.objectStore(SESSIONS).put(row);
  await indexTask(tx, row.projectId, row.id, row.meta);
  await done(tx);
}

export async function deleteSession(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([PROJECTS, SESSIONS], "readwrite");
  const s = tx.objectStore(SESSIONS);
  const row = (await result(s.get(id))) as StoredSession | undefined;
  s.delete(id);
  if (row) await indexTask(tx, row.projectId, id, null);
  await done(tx);
}

/** Keep the project's own list of its conversations right, in the same transaction. */
async function indexTask(tx: IDBTransaction, projectId: string, id: string, meta: TaskMeta | null): Promise<void> {
  const s = tx.objectStore(PROJECTS);
  const p = (await result(s.get(projectId))) as ProjectMeta | undefined;
  // Not listed yet at all: `listProjects` will read them, this one included.
  if (!p?.tasks) return;
  const rest = p.tasks.filter((t) => t.id !== id);
  s.put({ ...p, tasks: (meta ? [meta, ...rest] : rest).sort(newestFirst) });
}
