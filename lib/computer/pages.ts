/**
 * The pages of a project, made ready for a real browser.
 *
 * Most need nothing: they are sent as they are, and their links, scripts and
 * libraries work as they will wherever they are put. Only what no browser reads
 * by itself, such as JSX, is built first, in the way the pane builds it.
 */
import type { Transform } from "@/lib/chat/artifact-bundle";
import { buildArtifactDoc, needsTransform } from "@/lib/chat/artifact-doc";
import { withRuntime } from "@/lib/chat/artifact-runtime-load";
import { fileKind } from "@/lib/chat/file-kinds";

/** What Atlas gives its pages and a browser does not, kept where a browser keeps things. */
const STORAGE = `<script>window.storage={get:async function(k){var v=localStorage.getItem('atlas:'+k);return v===null?undefined:JSON.parse(v)},set:async function(k,v){localStorage.setItem('atlas:'+k,JSON.stringify(v===undefined?null:v))},delete:async function(k){localStorage.removeItem('atlas:'+k)},list:async function(p){return Object.keys(localStorage).filter(function(k){return k.indexOf('atlas:'+(p||''))===0}).map(function(k){return k.slice(6)})}}</script>`;

const OWN = /\bwindow\.storage\b|\bstorage\.(get|set|list|delete)\(|text\/babel|\b(from|import)\s*["'][^./"'h][^"']*["']/;

/** Where a file is found once its pages are served. */
export const pathOfPage = (file: string): string => (/\.html?$/i.test(file) ? file : `${file}.html`);

export async function pagesForChrome(files: ReadonlyMap<string, string>, entry: string, origin: string): Promise<{ files: Record<string, string>; errors: string[] }> {
  const type = fileKind(entry).kind;
  const code = files.get(entry) ?? "";
  const map = new Map(files);
  const all = Object.fromEntries(files);
  const plain = type === "html" && !needsTransform(entry, type, map) && ![code, ...[...files].filter(([p]) => /\.m?js$/i.test(p)).map(([, c]) => c)].some((c) => OWN.test(c));
  if (plain) return { files: all, errors: [] };
  const transform = needsTransform(entry, type, map) ? ((await import("@babel/standalone")).transform as unknown as Transform) : undefined;
  const built = buildArtifactDoc({ files: map, entry, artifact: { type, code }, origin, head: STORAGE, transform });
  if (built.errors.length) return { files: {}, errors: built.errors };
  return { files: { ...all, [pathOfPage(entry)]: await withRuntime(built.doc, origin) }, errors: [] };
}
