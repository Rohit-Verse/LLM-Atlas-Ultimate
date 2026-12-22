import type { ArtifactType } from "./artifact-sandbox";

/**
 * Hand-off of a whole project from the chat to its own browser tab.
 *
 * This used to be `sessionStorage` plus `window.open(url, "_blank",
 * "noopener")`, and it never worked: since Chrome 89 a window opened with
 * `noopener` starts with an EMPTY sessionStorage instead of a copy, so the new
 * tab always said "No artifact to preview". It also carried only the one file
 * on screen, so a multi-file project could not build there even when the
 * payload arrived.
 *
 * Now the payload is the whole project, in `localStorage` under an id that the
 * URL carries. That survives the tab opening, survives a reload of the tab, and
 * — because other tabs receive `storage` events — lets the open tab follow the
 * chat as the model writes new versions.
 *
 * Bounded: a handful of the most recent projects are kept and older ones are
 * pruned, so this never grows into a second copy of the conversation store.
 */

export const TAB_PREFIX = "atlas:artifact-tab:";
export const MAX_TABS = 6;

export interface ArtifactTabPayload {
  v: 1;
  id: string;
  title: string;
  /** The page the tab opens on. */
  entry: string;
  /** `[path, code]` for every file, latest version. */
  files: [string, string][];
  /** Each file's artifact type, by path. */
  types: [string, ArtifactType][];
  lang: string;
  /** The `window.storage` namespace, so the tab sees the same saved data. */
  artifactId: string | null;
  updatedAt: number;
}

const TYPES: ReadonlySet<string> = new Set([
  "html",
  "svg",
  "markdown",
  "code",
  "mermaid",
  "react",
  "document",
  "slides",
]);

/** An id that is safe in a URL and a storage key. */
export function tabIdFor(seed: string): string {
  const clean = seed.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return clean || Math.random().toString(36).slice(2, 12);
}

export function tabKey(id: string): string {
  return TAB_PREFIX + id;
}

export function tabUrl(id: string): string {
  return `/artifact/preview?id=${encodeURIComponent(id)}`;
}

function isPair(v: unknown): v is [string, string] {
  return Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && typeof v[1] === "string";
}

/** Parse a stored payload, or null if it is not one. Never throws. */
export function parseTabPayload(raw: string | null): ArtifactTabPayload | null {
  if (!raw) return null;
  let p: unknown;
  try {
    p = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (o.v !== 1 || typeof o.id !== "string" || typeof o.entry !== "string") return null;
  if (!Array.isArray(o.files) || !o.files.every(isPair)) return null;
  if (!Array.isArray(o.types) || !o.types.every((t) => isPair(t) && TYPES.has(t[1]))) return null;
  return {
    v: 1,
    id: o.id,
    title: typeof o.title === "string" ? o.title : "Artifact",
    entry: o.entry,
    files: o.files as [string, string][],
    types: o.types as [string, ArtifactType][],
    lang: typeof o.lang === "string" ? o.lang : "",
    artifactId: typeof o.artifactId === "string" ? o.artifactId : null,
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : 0,
  };
}

/** Everything stored, newest first. */
function storedIds(storage: Storage): { key: string; at: number }[] {
  const out: { key: string; at: number }[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(TAB_PREFIX)) continue;
    out.push({ key, at: parseTabPayload(storage.getItem(key))?.updatedAt ?? 0 });
  }
  return out.sort((a, b) => b.at - a.at);
}

/**
 * Store a project for a tab. Returns false when storage refused it (quota,
 * disabled storage), in which case the caller must not open the tab — an empty
 * tab is the bug this replaces.
 */
export function saveTabPayload(p: ArtifactTabPayload, storage: Storage): boolean {
  const write = () => storage.setItem(tabKey(p.id), JSON.stringify(p));
  try {
    write();
  } catch {
    // Most likely the quota: make room by dropping every other project, then try once more.
    try {
      for (const { key } of storedIds(storage)) if (key !== tabKey(p.id)) storage.removeItem(key);
      write();
    } catch {
      return false;
    }
  }
  try {
    for (const { key } of storedIds(storage).slice(MAX_TABS)) storage.removeItem(key);
  } catch {
    /* pruning is housekeeping */
  }
  return true;
}

export function loadTabPayload(id: string, storage: Storage): ArtifactTabPayload | null {
  try {
    return parseTabPayload(storage.getItem(tabKey(id)));
  } catch {
    return null;
  }
}

/** Whether a tab was ever opened for this project, so updates are worth writing. */
export function hasTabPayload(id: string, storage: Storage): boolean {
  try {
    return storage.getItem(tabKey(id)) !== null;
  } catch {
    return false;
  }
}

/** Same files, same entry: nothing for an open tab to reload. */
export function samePayload(a: ArtifactTabPayload | null, b: ArtifactTabPayload | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.id === b.id &&
    a.entry === b.entry &&
    a.files.length === b.files.length &&
    a.files.every(([p, c], i) => b.files[i][0] === p && b.files[i][1] === c)
  );
}
