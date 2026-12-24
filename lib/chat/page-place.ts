import type { ArtifactRuntimeError } from "./artifact-bridge";
import type { FileMap } from "./page-files";
import { scriptStart } from "./page-html";

/**
 * From a line of the document that ran to the line of the file it came from.
 *
 * A page is put together out of the project's files and a good deal more, so
 * the browser says "line 483" of a file that has two hundred. Whoever is to
 * mend it then looks for a line that is not there. What is told instead is the
 * file, the line in it, and what stands there.
 */

export interface Place {
  file: string;
  line: number;
  code: string;
}

const MOST_CODE = 140;

/** How far two texts agree around these lines, in both directions. */
function agreement(a: readonly string[], i: number, b: readonly string[], j: number): number {
  let n = 0;
  for (const step of [-1, 1]) {
    for (let k = step; Math.abs(k) <= 20 && a[i + k] !== undefined && a[i + k] === b[j + k]; k += step) n++;
  }
  return n;
}

/** Where this line of the document stands in the project, or null when it is not the project's. */
export function placeOf(doc: string, line: number, files: FileMap, entry: string): Place | null {
  const lines = doc.split("\n");
  if (!(line >= 1 && line <= lines.length)) return null;
  const at = (file: string, n: number): Place | null => {
    const code = files.get(file)?.split("\n")[n - 1]?.trim();
    return code === undefined ? null : { file, line: n, code: code.length > MOST_CODE ? `${code.slice(0, MOST_CODE)}…` : code };
  };

  // The script it is in begins at the last tag before it.
  let first = line - 1;
  while (first > 0 && !/<script\b/i.test(lines[first])) first--;
  const tag = lines[first].slice(lines[first].toLowerCase().lastIndexOf("<script")).match(/^<script\b[^>]*>/i)?.[0] ?? "";
  if (/\bdata-atlas-runtime=/.test(tag)) return null;

  let from = tag.match(/\bdata-from="([^"]*)"/)?.[1];
  if (from === "modules") {
    for (first = line - 1; first > 0 && !lines[first].startsWith("window.__atlas_def("); first--);
    from = lines[first].match(/^window\.__atlas_def\("([^"]*)"/)?.[1];
    if (!from) return null;
  }
  if (from) {
    // Below the line with the tag its first line begins.
    const n = line - 1 - first;
    if (files.has(from)) return at(from, n);
    const start = scriptStart(entry, files.get(entry) ?? "", from);
    return start ? at(entry, start + n - 1) : null;
  }

  // Left as it was written, somewhere in the page.
  const text = lines[line - 1];
  if (!text.trim()) return null;
  const page = (files.get(entry) ?? "").split("\n");
  let best = -1;
  let most = -1;
  page.forEach((l, i) => {
    if (l !== text) return;
    const n = agreement(lines, line - 1, page, i);
    if (n > most) [best, most] = [i, n];
  });
  return best < 0 ? null : at(entry, best + 1);
}

/** What the browser reported, with the place in the project instead of the one in the document. */
export function placed(e: ArtifactRuntimeError, doc: string, files: FileMap, entry: string): ArtifactRuntimeError {
  const { stack, line, ...rest } = e;
  const seen = [...(stack || e.message).matchAll(/\babout:srcdoc:(\d+):\d+/g)].map((m) => Number(m[1]));
  if (line) seen.push(line);
  const message = e.message.replace(/\n\s*(at\s|\S*@)[\s\S]*$/, "").trim() || e.message;
  for (const n of seen) {
    const place = placeOf(doc, n, files, entry);
    if (place) return { ...rest, message, ...place };
  }
  return { ...rest, message };
}
