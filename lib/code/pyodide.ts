"use client";

// Python runtime for Atlas Code, via Pyodide loaded lazily from jsDelivr
// (which serves CORP/CORS headers, so it loads fine on the cross-origin
// isolated /code page). The interpreter is a singleton: globals persist
// across run_python calls within a session, like a REPL.
//
// The Pyodide FS is separate from the workspace, so files are synced both
// ways around each run: the project's files go into the interpreter's cwd
// before it, so Python can `open("data.csv")`, and whatever Python wrote or
// changed comes back out after it, so a generated CSV, chart or module is a
// real project file.

import { execute } from "@/lib/python/execute";
import { PYODIDE_URL } from "@/lib/python/source";
import { fromBytes, inSkippedDir, type FileContent } from "./project/files";
import type { Workspace } from "./workspace";

declare global {
  // eslint-disable-next-line no-var
  var __atlasPyodide: Promise<any> | undefined;
}

function injectScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = src;
    s.crossOrigin = "anonymous";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("failed to load Pyodide from CDN"));
    document.head.appendChild(s);
  });
}

async function loadInner(): Promise<any> {
  await injectScript(`${PYODIDE_URL}pyodide.js`);
  const loadPyodide = (window as any).loadPyodide;
  if (!loadPyodide) throw new Error("Pyodide loader missing after script load");
  return loadPyodide({ indexURL: PYODIDE_URL });
}

/**
 * Load (or reuse) the page-wide Pyodide interpreter.
 *
 * A *rejection* is deliberately not memoised. Caching the promise is what makes
 * this a singleton, but caching a failed one made a single transient CDN blip
 * disable Python for the entire life of the tab, with no way back short of a
 * reload — the same reasoning that keeps `lib/chat/repo-idb.ts` from caching a
 * failed connection.
 */
export function getPyodide(): Promise<any> {
  if (!globalThis.__atlasPyodide) {
    globalThis.__atlasPyodide = loadInner().catch((e) => {
      globalThis.__atlasPyodide = undefined;
      throw e;
    });
  }
  return globalThis.__atlasPyodide;
}

export function isPyodideLoaded(): boolean {
  return !!globalThis.__atlasPyodide;
}

const MAX_SYNC_FILE = 2_000_000;
const MAX_OUTPUT = 16_000;
const HOME = "/home/pyodide";

/**
 * Every path the interpreter's cwd held after the last sync, so a file the
 * project has since deleted is removed from Python too, instead of being
 * written back as if Python had made it.
 */
let tracked = new Map<string, FileContent>();

function sameContent(a: FileContent | undefined, b: FileContent): boolean {
  if (a === undefined) return false;
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Workspace → Pyodide FS. Returns what was synced in. */
async function syncIn(py: any, workspace: Workspace): Promise<Map<string, FileContent>> {
  const synced = new Map<string, FileContent>();
  for (const e of await workspace.listFiles()) {
    if (e.size > MAX_SYNC_FILE) continue;
    let content: FileContent;
    try {
      content = await workspace.readRaw(e.path);
    } catch {
      continue;
    }
    const full = `${HOME}/${e.path}`;
    try {
      py.FS.mkdirTree(full.split("/").slice(0, -1).join("/"));
      py.FS.writeFile(full, content);
      synced.set(e.path, content);
    } catch {
      /* best effort */
    }
  }
  for (const path of tracked.keys()) {
    if (synced.has(path)) continue;
    try {
      py.FS.unlink(`${HOME}/${path}`);
    } catch {
      /* already gone */
    }
  }
  return synced;
}

/** Every file under the interpreter's cwd, as project-relative paths. */
function walk(py: any, dir = HOME, prefix = ""): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try {
    names = py.FS.readdir(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (name === "." || name === "..") continue;
    const full = `${dir}/${name}`;
    const rel = prefix ? `${prefix}/${name}` : name;
    let stat: any;
    try {
      stat = py.FS.stat(full);
    } catch {
      continue;
    }
    if (py.FS.isDir(stat.mode)) {
      if (!inSkippedDir(`${rel}/x`)) out.push(...walk(py, full, rel));
    } else if (stat.size <= MAX_SYNC_FILE) {
      out.push(rel);
    }
  }
  return out;
}

export interface PythonResult {
  output: string;
  error?: string;
  /** What had to be installed for it, and what could not be. */
  note?: string;
  /** Files Python created or changed, already written back to the workspace. */
  written: { path: string; before: FileContent | null; after: FileContent }[];
}

/** Run Python with captured stdout/stderr and the repr of a final expression. */
export async function runPython(code: string, workspace: Workspace | null): Promise<PythonResult> {
  const py = await getPyodide();
  // Chat runs its scripts elsewhere in the same interpreter where it has no worker.
  py.FS.chdir(HOME);
  let synced = workspace ? await syncIn(py, workspace) : new Map<string, FileContent>();

  let out = "";
  const capture = (s: string) => {
    if (out.length < MAX_OUTPUT) out += s + "\n";
  };
  const { error, installed, lacking } = await execute(py, {
    code,
    cwd: HOME,
    print: capture,
    again: async () => {
      out = "";
      if (workspace) synced = await syncIn(py, workspace);
    },
  });

  const written: PythonResult["written"] = [];
  if (workspace) {
    const now = new Map<string, FileContent>();
    for (const path of walk(py)) {
      let content: FileContent;
      try {
        content = fromBytes(path, py.FS.readFile(`${HOME}/${path}`) as Uint8Array);
      } catch {
        continue;
      }
      now.set(path, content);
      const before = synced.get(path);
      if (sameContent(before, content)) continue;
      try {
        await workspace.writeFile(path, content);
        written.push({ path, before: before ?? null, after: content });
      } catch {
        /* too large, or the workspace refused it */
      }
    }
    tracked = now;
  }

  const note = [installed.length ? `Installed: ${installed.join(", ")}.` : "", lacking].filter(Boolean).join(" ");
  return { output: out.slice(0, MAX_OUTPUT), error, ...(note ? { note } : {}), written };
}
