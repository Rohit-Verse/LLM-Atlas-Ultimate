/** The files of a project, by path, and what an address inside it means. */

/** What each file holds, by its path in the project. */
export type FileMap = ReadonlyMap<string, string>;

/** Tried when an address has no extension, in the order a bundler would. */
const ENDINGS = ["", ".jsx", ".tsx", ".js", ".ts", ".mjs", ".css", ".json", "/index.jsx", "/index.tsx", "/index.js", "/index.ts"];

/** Whether something is a page, rather than a module that draws one. */
export const isHtmlEntry = (path: string) => /\.html?$/i.test(path);

/** `./a/../b`, seen from the folder of a file. */
export function resolveRelative(fromPath: string, spec: string): string {
  const base = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const out: string[] = [];
  for (const p of (base ? `${base}/${spec}` : spec).split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

/** Whether it names a file of the project: relative, from its root, or by the `@/` most templates have. */
export const isProjectPath = (spec: string) => /^(\.|\/(?!\/)|[@~]\/)/.test(spec);

/** The file an address means, or null when there is none. */
export function resolveSpecifier(fromPath: string, spec: string, files: FileMap): string | null {
  if (!isProjectPath(spec)) return null;
  const bare = spec.replace(/[?#].*$/, "");
  const rest = bare.replace(/^[@~]?\//, "");
  // From the root, and for a project that is not at the root of the chat, from the page itself.
  const targets = bare.startsWith(".") ? [resolveRelative(fromPath, bare)] : [resolveRelative("", rest), `src/${resolveRelative("", rest)}`, `public/${resolveRelative("", rest)}`, resolveRelative(fromPath, rest), resolveRelative(fromPath, `src/${rest}`)];
  for (const target of targets) {
    for (const ending of ENDINGS) if (files.has(target + ending)) return target + ending;
    // TypeScript has its files imported under the name they will have.
    const stem = target.replace(/\.jsx?$/, "");
    if (stem !== target) for (const ending of [".ts", ".tsx", ".jsx"]) if (files.has(stem + ending)) return stem + ending;
  }
  return null;
}

const LEADS_TO = /<a\b[^>]*?\bhref\s*=\s*["']([^"'?#]+\.html?)(?:[?#][^"']*)?["'][^>]*>/gi;
const IS_HERE = /\baria-current\s*=\s*["']?(?:page|true)|\bclass\s*=\s*["'][^"']*\b(?:active|current|selected)\b/i;

/** The pages of its own that a page has links to, and which of the links it marks as the current one. */
export const pagesFrom = (path: string, html: string): { path: string; here: boolean }[] =>
  [...html.matchAll(LEADS_TO)].flatMap(([tag, ref]) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) return [];
    return [{ path: resolveRelative(ref.startsWith("/") ? "" : path, ref), here: IS_HERE.test(tag) }];
  });

const LINKED = /<(?:link|script)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"'?#]+)["']/gi;

/** The scripts and stylesheets of its own that a page loads, as paths. */
export const linkedFrom = (path: string, html: string): string[] =>
  [...html.matchAll(LINKED)].flatMap(([, ref]) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref) || !/\.(?:css|[cm]?js|jsx|tsx?|json)$/i.test(ref)) return [];
    return [ref.startsWith("/") ? resolveRelative("", ref) : resolveRelative(path, ref)];
  });
