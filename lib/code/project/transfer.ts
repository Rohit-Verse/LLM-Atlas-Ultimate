/**
 * Getting a project in and out: zip archives, a folder from disk, and a
 * GitHub repository (which arrives as a zip).
 *
 * Imports drop what never belongs in a project's storage (dependencies, git
 * internals, build output), keep binary files as bytes, and refuse anything
 * implausibly large rather than filling the browser's quota.
 *
 * Pure apart from the `File` reads in `filesFromFolder`; zip handling is
 * fflate, the one dependency allowed for it.
 */

import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { fromBytes, inSkippedDir, normalizeProjectPath, SKIP_DIRS, type FileContent } from "./files";

export const MAX_IMPORT_FILES = 5_000;
export const MAX_IMPORT_BYTES = 80 * 1024 * 1024;
const MAX_ONE_FILE = 10 * 1024 * 1024;

export interface ImportResult {
  files: Record<string, FileContent>;
  skipped: number;
  /** A single top-level folder every entry sat in, which was removed. */
  stripped: string | null;
}

/** If every path starts with the same folder (GitHub's `repo-sha/`), drop it. */
function commonRoot(paths: string[]): string | null {
  if (!paths.length) return null;
  const first = paths[0].split("/")[0];
  if (!first || !paths.every((p) => p.startsWith(`${first}/`))) return null;
  return first;
}

function collect(entries: [string, Uint8Array][]): ImportResult {
  const usable = entries.filter(([p]) => !p.endsWith("/"));
  const stripped = commonRoot(usable.map(([p]) => p));
  const files: Record<string, FileContent> = {};
  let skipped = 0;
  let total = 0;
  for (const [rawPath, bytes] of usable) {
    const rel = stripped ? rawPath.slice(stripped.length + 1) : rawPath;
    let path: string;
    try {
      path = normalizeProjectPath(rel);
    } catch {
      skipped++;
      continue;
    }
    const top = path.split("/")[0];
    if (inSkippedDir(path) || SKIP_DIRS.has(top) || path.endsWith(".DS_Store") || bytes.byteLength > MAX_ONE_FILE) {
      skipped++;
      continue;
    }
    if (Object.keys(files).length >= MAX_IMPORT_FILES) throw new Error(`More than ${MAX_IMPORT_FILES} files; import a smaller part of the project.`);
    total += bytes.byteLength;
    if (total > MAX_IMPORT_BYTES) throw new Error("The project is over 80 MB without its dependencies; import a smaller part of it.");
    files[path] = fromBytes(path, bytes);
  }
  return { files, skipped, stripped };
}

/** Files from a .zip. */
export function filesFromZip(zip: Uint8Array): ImportResult {
  let entries: Record<string, Uint8Array>;
  try {
    // Skip dependency and git folders before they are even inflated.
    entries = unzipSync(zip, {
      filter: (f) => !f.name.split("/").some((seg) => SKIP_DIRS.has(seg)) && f.originalSize <= MAX_ONE_FILE,
    });
  } catch (e) {
    throw new Error(`That is not a readable zip file (${(e as Error).message}).`);
  }
  return collect(Object.entries(entries));
}

/** Files from a folder picked with `<input webkitdirectory>`. */
export async function filesFromFolder(list: FileList | File[]): Promise<ImportResult> {
  const picked = Array.from(list);
  const entries: [string, Uint8Array][] = [];
  for (const f of picked) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (rel.split("/").some((seg) => SKIP_DIRS.has(seg)) || f.size > MAX_ONE_FILE) continue;
    entries.push([rel, new Uint8Array(await f.arrayBuffer())]);
  }
  const result = collect(entries);
  result.skipped += picked.length - entries.length;
  return result;
}

/** The project as a .zip, inside a folder named after it. */
export function projectZip(name: string, files: Record<string, FileContent>): Uint8Array {
  const folder = name.trim().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "project";
  const tree: Zippable = {};
  for (const [path, content] of Object.entries(files)) {
    tree[`${folder}/${path}`] = typeof content === "string" ? strToU8(content) : content;
  }
  return zipSync(tree, { level: 6 });
}

/** A project name from an archive or folder name. */
export function nameFrom(source: string): string {
  return (
    source
      .replace(/\.zip$/i, "")
      .replace(/-[0-9a-f]{7,40}$/i, "")
      .replace(/[-_]+/g, " ")
      .trim() || "Imported project"
  );
}
