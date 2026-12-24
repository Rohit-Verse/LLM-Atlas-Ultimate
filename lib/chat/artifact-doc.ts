import type { Transform } from "./artifact-bundle";
import { isExecutable, withCsp, type Artifact, type ArtifactType } from "./artifact-sandbox";
import { entryPathOf } from "./file-kinds";
import { isHtmlEntry, type FileMap } from "./page-files";
import { assemblePage, pageNeedsBabel } from "./page-html";
import { frameShims } from "./page-shims";

/**
 * The one place the document of a page is built.
 *
 * The preview, a tab of its own and the hidden try-out all call this. The only
 * thing they may differ in is the `head` they put in. A check that builds a
 * document of its own does not check what the person sees.
 *
 * Pure: no React, no DOM, and Babel is handed in, so that this holds is a test
 * and not a comment.
 */

export interface DocInput {
  /** Every file of the project, newest version of each, by its path in it. */
  files: FileMap;
  /** Which of them is shown. */
  entry: string;
  artifact: Pick<Artifact, "type" | "code">;
  /** An absolute address: the frame has none of its own to complete one from. */
  origin: string;
  /** Goes before anything of the page: error reports, storage, print. */
  head?: string;
  /** Babel, when `needsTransform` says so. */
  transform?: Transform;
}

export interface DocResult {
  /** The whole document, or "" when there are `errors`. */
  doc: string;
  /** Why it cannot be shown at all. */
  errors: string[];
  /**
   * What is wrong with it although it is shown.
   *
   * A page is written before the files it names, and a browser shows one whose
   * stylesheet is missing. So does this, and the model is told what is missing.
   */
  warnings: string[];
}

/** Whether the file is a page itself, or a module that draws one. */
const isMarkup = (entry: string, type: ArtifactType, files: FileMap) => isHtmlEntry(entry) || (type === "html" && files.size <= 1);

/** Whether Babel has to be there. It is 3 MB, so it is loaded for those that need it. */
export function needsTransform(entry: string, type: ArtifactType, files: FileMap): boolean {
  if (!isExecutable(type) || type === "svg") return false;
  return isMarkup(entry, type, files) ? pageNeedsBabel(entry, files.get(entry) ?? "", files) : true;
}

/** An empty page around a component. White, which is what a browser starts with and what models count on. */
const around = (entry: string) =>
  `<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font-family:system-ui,sans-serif}</style></head><body><div id="root"></div><script type="text/babel" data-type="module" src="/${entry}"></script></body></html>`;

const picture = (svg: string) =>
  `<html><head><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100vh}</style></head><body>${svg.replace(/^\s*<\?xml[^>]*\?>/, "")}</body></html>`;

export function buildArtifactDoc({ files, entry, artifact, origin, head = "", transform }: DocInput): DocResult {
  if (!isExecutable(artifact.type)) return { doc: "", errors: [], warnings: [] };
  const shims = frameShims(entry, files) + head;
  if (artifact.type === "svg") return { doc: withCsp(picture(artifact.code), origin, shims), errors: [], warnings: [] };

  const markup = isMarkup(entry, artifact.type, files);
  const page = assemblePage({ entry, html: markup ? (files.get(entry) ?? artifact.code) : around(entry), files, origin, transform, mount: markup ? undefined : entry });
  if (page.errors.length) return { doc: "", errors: page.errors, warnings: page.warnings };
  return { doc: withCsp(page.html, origin, shims + page.head), errors: [], warnings: page.warnings };
}

/** One file of a build, with its version history. Mirrors the panel's shape. */
export interface ArtifactFileLike {
  path: string;
  versions: { code: string; type: ArtifactType; complete?: boolean }[];
}

export interface VerifyTarget {
  files: FileMap;
  entry: string;
  artifact: { type: ArtifactType; code: string };
}

/**
 * What, if anything, is worth running from a set of artifact files.
 *
 * Returns `null` when there is nothing executable — a report, a deck, a diagram
 * or a snippet. Those render through the app's own trusted Markdown renderer and
 * have no runtime to fail in, so verifying them would be spending a frame to
 * learn nothing.
 *
 * `prefer` is the one that is meant when there are several pages.
 *
 * Only the newest version of each file is considered. A build's history is per
 * file, and mixing version 3 of one file with version 1 of another would produce
 * a combination that never existed.
 */
export function verifyEntryOf(files: ArtifactFileLike[], prefer?: string): VerifyTarget | null {
  const latest = new Map<string, { code: string; type: ArtifactType; complete?: boolean }>();
  for (const f of files) {
    const v = f.versions[f.versions.length - 1];
    if (v) latest.set(f.path, v);
  }
  if (latest.size === 0) return null;

  // A half-written fence is not a failure to report — it is a response still
  // arriving, or one the provider truncated. Either way the code is a fragment
  // and running it would manufacture errors the model did not make.
  for (const v of latest.values()) if (v.complete === false) return null;

  const runnable = [...latest.entries()].filter(([, v]) => isExecutable(v.type));
  if (runnable.length === 0) return null;

  const entry = runnable.some(([p]) => p === prefer) ? prefer : entryPathOf(runnable.map(([p]) => p));
  if (!entry) return null;
  const artifact = latest.get(entry);
  if (!artifact) return null;

  // The map keeps every file, not just the runnable ones: a page imports its
  // stylesheet, and a component tree reaches modules that are not entries.
  return {
    files: new Map([...latest].map(([p, v]) => [p, v.code])),
    entry,
    artifact: { type: artifact.type, code: artifact.code },
  };
}

