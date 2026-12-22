/**
 * What a file in a Code project is, independent of where it is stored.
 *
 * The old rule was an allowlist of "text" extensions, so a `.go`, `.rs`,
 * `.java` or `Makefile`-style file was refused by `read_file` as binary and a
 * real repository imported half-readable. The rule is now the other way round:
 * a short list of extensions that are known to be binary, and a byte sniff for
 * anything that arrives as bytes (an import), the way git decides.
 *
 * Pure.
 */

/** Text, or the raw bytes of something that is not. */
export type FileContent = string | Uint8Array;

export interface ProjectFile {
  path: string;
  content: FileContent;
}

const BINARY_EXT = new Set([
  // images
  "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "icns", "tif", "tiff", "psd",
  // fonts
  "woff", "woff2", "ttf", "otf", "eot",
  // audio / video
  "mp3", "wav", "ogg", "flac", "aac", "m4a", "mp4", "webm", "mov", "avi", "mkv",
  // archives and packages
  "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "tar", "jar", "war", "whl", "egg",
  // compiled and native
  "wasm", "exe", "dll", "so", "dylib", "o", "a", "class", "pyc", "pyo", "node", "bin",
  // documents and data
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "sqlite", "db", "parquet",
]);

/** The extension, lower-cased, or "" for a name without one (`Makefile`, `.env`). */
export function extOf(path: string): string {
  const base = path.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** Whether a path names something that is not text, by its extension alone. */
export function isBinaryPath(path: string): boolean {
  return BINARY_EXT.has(extOf(path));
}

export function isTextPath(path: string): boolean {
  return !isBinaryPath(path);
}

/**
 * Whether bytes are text. A NUL in the first 8 KB means binary, as git decides;
 * otherwise they must decode as UTF-8.
 */
export function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8_000);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, Math.min(bytes.length, 64_000)));
    return false;
  } catch {
    // A multi-byte character cut by the 64 KB window is not evidence of binary.
    return bytes.length <= 64_000;
  }
}

/** Decode bytes as text when they are text, otherwise keep them as bytes. */
export function fromBytes(path: string, bytes: Uint8Array): FileContent {
  if (isBinaryPath(path) || looksBinary(bytes)) return bytes;
  return new TextDecoder().decode(bytes);
}

export function sizeOf(content: FileContent): number {
  return typeof content === "string" ? new TextEncoder().encode(content).length : content.byteLength;
}

/** Directories never listed, searched, snapshotted, persisted or exported. */
export const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "__pycache__", ".venv", ".cache"]);

/** Is any segment of the path a skipped directory? */
export function inSkippedDir(path: string): boolean {
  const parts = path.split("/");
  for (let i = 0; i < parts.length - 1; i++) if (SKIP_DIRS.has(parts[i])) return true;
  return false;
}

/**
 * A project-relative path, or an error.
 *
 * Accepts `./a/b`, `/a/b` and `a\\b`; refuses an empty path and any `..`
 * segment, so nothing the model writes can address a file outside the project.
 */
export function normalizeProjectPath(input: unknown): string {
  const s = String(input ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "");
  if (!s || s === ".") throw new Error("path is required");
  const parts = s.split("/");
  if (parts.some((p) => p === "..")) throw new Error("path may not contain ..");
  return parts.filter((p) => p !== ".").join("/");
}

/** The directory part of a path, "" at the root. */
export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}
