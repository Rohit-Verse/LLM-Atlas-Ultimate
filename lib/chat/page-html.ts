import { bundleModules, compileScript, mountModule, runModule, scanImports, type Transform } from "./artifact-bundle";
import { escapeScriptBody } from "./artifact-runtime-inline";
import { isTailwind4, isTailwindCss, notHere, notWritten, pageCss, pageNotes, styleTag } from "./page-css";
import { resolveSpecifier, type FileMap } from "./page-files";
import { fontFiles, isRemote, libraryFile, libraryFiles, packageAt, scriptTag, takenForGranted, usesTailwind, type Wanted } from "./page-libs";

/**
 * One document out of a page and the files it uses.
 *
 * The frame a page runs in can fetch nothing, so everything has to be in the
 * document: its stylesheets and scripts, the libraries it loads from elsewhere
 * (served from here), the modules it imports. The aim is that a page does what
 * it would do in a browser of its own, in the same order: a script with `defer`
 * runs when the page is there, a module after that, and a style that comes
 * later still wins.
 */

const ATTRIBUTES = String.raw`((?:"[^"]*"|'[^']*'|[^'">])*)`;
const PIECE = new RegExp(String.raw`<!--[\s\S]*?-->|<(script|style)\b${ATTRIBUTES}>([\s\S]*?)<\/\1\s*>|<link\b${ATTRIBUTES}>`, "gi");

/** The attributes of a tag. One without a value has "". */
export function attributesOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name, a, b, c] of text.matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) out[name.toLowerCase()] ??= (a ?? b ?? c ?? "").replaceAll("&amp;", "&");
  return out;
}

/** Loaded for what is done here anyway, or for something a preview has no use for. */
const NOT_NEEDED = /^(@babel\/standalone|babel-(standalone|core|polyfill)|es-module-shims|core-js|regenerator-runtime|prop-types|html5shiv|respond(\.js)?|popper(\.js)?|@popperjs\/core|@tailwindcss\/(forms|typography|aspect-ratio|line-clamp|container-queries))$/;
const NOT_WANTED = /googletagmanager\.com|google-analytics\.com|plausible\.io|clarity\.ms|connect\.facebook\.net|hotjar\.com|cdn\.jsdelivr\.net\/npm\/@vercel/i;

const COMPILED = /^text\/(babel|jsx|typescript|tsx)$/;
const SCRIPT_TYPES = /^$|^module$|^(text|application)\/(x-)?(java|ecma)script$/;

type Script =
  | { is: "data" }
  | { is: "dropped" }
  | { is: "map"; map: Record<string, string> }
  | { is: "library"; want: Wanted; later: boolean }
  | { is: "absent"; warning: string }
  | { is: "code"; path: string; code: string; attrs: Record<string, string>; module: boolean; compiled: boolean; later: boolean };

function readScript(entry: string, files: FileMap, attrs: Record<string, string>, body: string, n: number): Script {
  const type = (attrs.type ?? "").toLowerCase().trim();
  const src = attrs.src?.trim();
  if (type === "importmap") {
    try {
      return { is: "map", map: (JSON.parse(body) as { imports?: Record<string, string> }).imports ?? {} };
    } catch {
      return { is: "dropped" };
    }
  }
  if ("nomodule" in attrs) return { is: "dropped" };
  if (!SCRIPT_TYPES.test(type) && !COMPILED.test(type)) {
    const target = src && !isRemote(src) ? resolveSpecifier(entry, /^[./]/.test(src) ? src : `./${src}`, files) : null;
    return target ? { is: "code", path: target, code: files.get(target) ?? "", attrs, module: false, compiled: false, later: false } : { is: "data" };
  }
  const later = !!src && ("defer" in attrs || "async" in attrs);
  if (src && isRemote(src)) {
    if (NOT_WANTED.test(src)) return { is: "dropped" };
    const want = packageAt(src);
    if (want && NOT_NEEDED.test(want.name)) return { is: "dropped" };
    return want && libraryFile(want, "script") ? { is: "library", want, later } : { is: "absent", warning: notHere(entry, "script", src) };
  }
  const path = src ? resolveSpecifier(entry, /^[./@]/.test(src) ? src : `./${src}`, files) : `${entry} (script ${n})`;
  if (!path) return { is: "absent", warning: notWritten(entry, "script", src!) };
  const code = src ? (files.get(path) ?? "") : body;
  const typed = COMPILED.test(type) || /\.(jsx|tsx?|mts)$/i.test(path);
  const imports = scanImports(code).length > 0;
  const linked = type === "module" || attrs["data-type"] === "module" || (typed && (imports || /\.(jsx|tsx?|mts)$/i.test(path)));
  return { is: "code", path, code, attrs, module: linked, compiled: typed || (linked && imports), later: later || linked || typed };
}

/** The line of a page on which the script that has no file of its own begins, by the name it goes by here. */
export function scriptStart(entry: string, html: string, name: string): number | null {
  const n = Number(name.match(/ \(script (\d+)\)$/)?.[1]);
  const tag = n ? [...html.matchAll(PIECE)].filter((m) => m[1]?.toLowerCase() === "script")[n - 1] : undefined;
  if (!tag || name !== `${entry} (script ${n})`) return null;
  return html.slice(0, tag.index + tag[0].indexOf(">", "<script".length + (tag[2]?.length ?? 0)) + 1).split("\n").length;
}

interface Piece {
  at: number;
  end: number;
  style?: { attrs: Record<string, string>; raw: string; css: string };
  link?: Record<string, string>;
  script?: Script;
}

function piecesOf(entry: string, html: string, files: FileMap): Piece[] {
  const out: Piece[] = [];
  let n = 0;
  for (const m of html.matchAll(PIECE)) {
    const where = { at: m.index, end: m.index + m[0].length };
    const kind = m[1]?.toLowerCase();
    if (kind === "script") out.push({ ...where, script: readScript(entry, files, attributesOf(m[2]), m[3], ++n) });
    else if (kind === "style") out.push({ ...where, style: { attrs: attributesOf(m[2]), raw: m[0], css: m[3] } });
    else if (/^<link/i.test(m[0])) out.push({ ...where, link: attributesOf(m[4]) });
  }
  return out;
}

/** Whether a page has something in it that Babel has to read first. It is large, so it is loaded only then. */
export const pageNeedsBabel = (entry: string, html: string, files: FileMap) => piecesOf(entry, html, files).some((p) => p.script?.is === "code" && p.script.compiled);

const before = (html: string, tag: RegExp, text: string) => {
  let at = -1;
  for (const m of html.matchAll(tag)) at = m.index;
  return at < 0 ? null : html.slice(0, at) + text + html.slice(at);
};

export interface AssembledPage {
  html: string;
  /** Goes before everything else of the page: what its scripts take for granted. */
  head: string;
  /** Nothing can be shown until these are put right. */
  errors: string[];
  /** Shown all the same, and still to be put right. */
  warnings: string[];
}

export function assemblePage(input: {
  entry: string;
  html: string;
  files: FileMap;
  origin: string;
  transform?: Transform;
  /** A module that is the page: what it exports is shown. */
  mount?: string;
}): AssembledPage {
  const { entry, html, files, origin, transform, mount } = input;
  const notes = pageNotes();
  const pieces = piecesOf(entry, html, files);
  const placed = new Set<string>();
  /** The tags for these files, except for those that are on the page already. */
  const tags = (list: Iterable<string>) => {
    let out = "";
    for (const f of list) {
      if (placed.has(f)) continue;
      placed.add(f);
      out += scriptTag(origin, f);
    }
    return out;
  };

  // ── What the scripts take for granted ──
  const map: Record<string, string> = {};
  const tagged = new Set<string>();
  const code: string[] = [];
  let tailwind: string | null = null;
  for (const { script, style, link } of pieces) {
    if (script?.is === "map") Object.assign(map, script.map);
    if (script?.is === "library") tagged.add(script.want.name);
    if (script?.is === "code") code.push(script.code);
    const want = link?.href && isRemote(link.href) ? packageAt(link.href) : null;
    if (want) tagged.add(want.name);
    const css = style?.css ?? (link?.href && !want && /\bstylesheet\b/i.test(link.rel ?? "") ? files.get(resolveSpecifier(entry, /^[./@]/.test(link.href) ? link.href : `./${link.href}`, files) ?? "") : undefined);
    if (css && isTailwindCss(css)) tailwind = isTailwind4(css) ? "tailwind4.js" : "tailwind.js";
  }

  // ── Modules ──
  const withInline = new Map(files);
  const entries: string[] = [];
  for (const { script } of pieces) {
    if (script?.is !== "code" || !script.module || !script.compiled) continue;
    withInline.set(script.path, script.code);
    entries.push(script.path);
  }
  if (mount) notes.libraries.push({ name: "react-dom", path: "", version: "" });
  const bundle = entries.length && transform ? bundleModules(entries, withInline, transform, notes, map) : null;
  const noBabel = !transform && pieces.some((p) => p.script?.is === "code" && p.script.compiled);
  const errors = noBabel ? [`Cannot build "${entry}": no JavaScript transform was provided.`] : (bundle?.errors ?? []);
  if (mount && errors.length) return { html: "", head: "", errors, warnings: [] };
  // A page whose script cannot be read still is a page.
  for (const e of errors) notes.warnings.add(e);

  for (const path of bundle?.order ?? []) code.push(withInline.get(path) ?? "");
  for (const s of bundle?.styles ?? []) if (isTailwindCss(s.css)) tailwind = isTailwind4(s.css) ? "tailwind4.js" : "tailwind.js";
  if (!tagged.has("tailwindcss") && !tagged.has("@tailwindcss/browser")) {
    if (!tailwind && usesTailwind([html, ...code].join("\n"))) tailwind = "tailwind.js";
  } else tailwind = null;
  const config = tailwindConfig(files);
  const granted = takenForGranted(code.join("\n")).filter((w) => !tagged.has(w.name));
  const head = tags(libraryFiles(granted)) + (tailwind ? tags([tailwind]) + config : "");

  // ── The page, piece by piece ──
  const last: string[] = [];
  const show = (piece: Piece): string => {
    const { link, style, script } = piece;
    if (link) return linkTag(link);
    if (style) {
      const css = pageCss(entry, style.css, files, notes);
      const fonts = tags(notes.runtime);
      if (css === style.css && !isTailwindCss(css)) return fonts + style.raw;
      return fonts + styleTag(css, entry, "media" in style.attrs ? ` media="${style.attrs.media}"` : "");
    }
    if (!script || script.is === "dropped" || script.is === "map") return "";
    // One that already stands where it runs is left as it was written.
    if (script.is === "data" || (script.is === "code" && !script.compiled && !script.later && !script.attrs.src)) return html.slice(piece.at, piece.end);
    if (script.is === "absent") {
      notes.warnings.add(script.warning);
      return "";
    }
    if (script.is === "library") {
      const tag = tags(libraryFiles([script.want])) + (script.want.name === "tailwindcss" ? config : "");
      if (!script.later) return tag;
      last.push(tag);
      return "";
    }
    const tag = codeTag(script);
    if (!script.later) return tag;
    last.push(tag);
    return "";
  };

  const linkTag = (link: Record<string, string>): string => {
    const href = link.href?.trim() ?? "";
    const rel = (link.rel ?? "").toLowerCase();
    // Loaded ahead and switched on by a script is still a stylesheet.
    const isStyle = /\bstylesheet\b/.test(rel) || (/\bpreload\b/.test(rel) && link.as === "style" && "onload" in link);
    // Icons, connections opened ahead and the like: none of it does anything here.
    if (!isStyle || !href) return "";
    const fonts = fontFiles(href);
    if (fonts) return tags(fonts);
    if (isRemote(href)) {
      const want = packageAt(href);
      const file = want && libraryFile(want, "style");
      if (file) return tags([file]) + (want.name === "tailwindcss" ? config : "");
      notes.warnings.add(notHere(entry, "stylesheet", href));
      return "";
    }
    const target = resolveSpecifier(entry, /^[./@]/.test(href) ? href : `./${href}`, files);
    if (!target) {
      notes.warnings.add(notWritten(entry, "stylesheet", href));
      return "";
    }
    const css = pageCss(target, files.get(target) ?? "", files, notes);
    return tags(notes.runtime) + styleTag(css, target, "media" in link && link.media !== "print" ? ` media="${link.media}"` : link.media === "print" && !("onload" in link) ? ' media="print"' : "");
  };

  const codeTag = (s: Extract<Script, { is: "code" }>): string => {
    if (s.compiled) {
      if (!transform || errors.length) return "";
      if (s.module) return `<script>${escapeScriptBody(s.path === mount ? mountModule(s.path) : runModule(s.path))}</script>`;
      try {
        return `<script data-from="${s.path}">\n${escapeScriptBody(compileScript(s.path, s.code, transform))}\n</script>`;
      } catch (e) {
        notes.warnings.add(`${s.path}: ${(e as Error).message}`);
        return "";
      }
    }
    const kept = Object.entries(s.attrs)
      .filter(([k]) => !/^(src|defer|async|integrity|crossorigin|referrerpolicy)$/.test(k))
      .map(([k, v]) => ` ${k}="${v.replaceAll('"', "&quot;")}"`)
      .join("");
    return `<script${kept}${s.attrs.src ? ` data-from="${s.path}"` : ""}>\n${escapeScriptBody(s.code)}\n</script>`;
  };

  let out = "";
  let at = 0;
  for (const piece of pieces) {
    out += inStyles(html.slice(at, piece.at), entry, files, notes) + show(piece);
    at = piece.end;
  }
  out += inStyles(html.slice(at), entry, files, notes);

  if (bundle?.styles.length) {
    const styles = bundle.styles.map((s) => styleTag(s.css, s.path)).join("");
    out = before(out, /<\/head\s*>/gi, styles) ?? styles + out;
  }
  // Everything that waits for the page, in its order, after what the modules need.
  const modules = bundle && !errors.length ? tags(notes.runtime) + tags(libraryFiles(notes.libraries)) + `<script data-from="modules">\n${escapeScriptBody(bundle.code)}\n</script>` : "";
  const tail = modules + last.join("");
  if (tail) out = before(out, /<\/body\s*>/gi, tail) ?? out + tail;

  return { html: out, head, errors: [], warnings: [...notes.warnings] };
}

/** Pictures named in `style="…"`. The rest of the markup stays as it is. */
function inStyles(markup: string, entry: string, files: FileMap, notes: ReturnType<typeof pageNotes>): string {
  return markup.replace(/(\sstyle\s*=\s*)("[^"]*url\([^"]*"|'[^']*url\([^']*')/gi, (_, name: string, value: string) => {
    const quote = value[0];
    const css = pageCss(entry, value.slice(1, -1).replaceAll("&quot;", '"'), files, notes);
    return `${name}${quote}${css.replaceAll('"', quote === '"' ? "'" : '"')}${quote}`;
  });
}

/** A project's own settings for Tailwind, handed to the one in the page. */
function tailwindConfig(files: FileMap): string {
  const path = ["js", "cjs", "mjs", "ts"].map((e) => `tailwind.config.${e}`).find((p) => files.has(p));
  if (!path) return "";
  const code = files
    .get(path)!
    .replace(/^\s*import\s[^;\n]*;?\s*$/gm, "")
    .replace(/export\s+default\s+/, "module.exports = ")
    .replace(/\s+satisfies\s+Config\b/g, "")
    .replace(/:\s*Config\b/g, "");
  return `<script data-from="${path}">(function(){var module={exports:{}},exports=module.exports,require=function(){return null};\n${escapeScriptBody(code)}\ntailwind.config=module.exports})();</script>`;
}
