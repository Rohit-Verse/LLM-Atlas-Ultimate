import type { Artifact, ArtifactType } from "./artifact-sandbox";
import { documentTitle } from "./document";
import { defaultPath, fileKind } from "./file-kinds";
import { linkedFrom, pagesFrom } from "./page-files";

/**
 * Finding the files a reply holds.
 *
 * What someone will want to keep and look at is a file; code that explains
 * something is part of the answer, and stays in it. `isFile` draws the line.
 *
 * This used to live inside `components/chat/artifact-panel.tsx` as a single
 * regex, `/```(\w+)?\n([\s\S]*?)```/g`, and that regex is why Atlas could not
 * show a landing page. It requires a *closing* fence, so a reply truncated by
 * the provider's output limit — which is exactly what a 600-line page hits —
 * matched nothing at all. No match meant no artifact, no artifact meant the
 * Artifact button never rendered, and the user saw a wall of raw HTML with no
 * way to preview it.
 *
 * So the scanner here is deliberately forgiving about the ways a real model
 * ends a message:
 *
 *  - **An unterminated final fence still counts.** That single change is what
 *    makes both live streaming preview and truncated output render.
 *  - **CRLF works.** The old `(\w+)?\n` never matched `html\r\n`.
 *  - **Fences longer than three backticks work**, which is how a model wraps
 *    content that itself contains a fence.
 *  - **Every block is returned**, not just the first — a reply can contain a
 *    page and a snippet, and the page is not always first.
 *  - **A name counts wherever it was put.** Asked for `path="styles.css"`,
 *    models also write ```css styles.css, ```css:styles.css, a bold name on the
 *    line above, or a comment on the first line. One that says nothing at all is
 *    still found when the page beside it asks for a stylesheet nobody wrote.
 *
 * Pure and DOM-free so it can be tested from the node-only suite, unlike the
 * client component it came from.
 */

/** One fenced block, with the source range it occupied. */
export interface RawBlock {
  lang: string;
  code: string;
  /** Offset of the opening fence in the original string. */
  start: number;
  /** Offset just past the closing fence, or the end of input if unterminated. */
  end: number;
  /** False when the message ended before the closing fence arrived. */
  closed: boolean;
  /**
   * The file this block is, when the fence named one:
   * ` ```html path="index.html" `. Relative, validated, and absent unless the
   * model actually said so — see `parseFenceInfo`.
   */
  path?: string;
  /** A name it has without being asked for one that way: beside its language, on the line above, in its first comment. */
  near?: string;
  /** An explicit `title="…"`, which overrides the derived one. */
  titleAttr?: string;
}

/** A file plus where it came from, so its block can be taken out or replaced. */
export interface ArtifactMatch extends Artifact {
  path: string;
  start: number;
  end: number;
}

// The third group is CommonMark's "info string" remainder: everything after the
// language word. It used to be required to be empty, which meant a fence
// carrying any metadata at all was not recognised as a fence.
// It cannot hold a backtick: ```npm install``` on one line is not a block.
const OPEN_FENCE = /^ {0,3}(`{3,})[ \t]*([A-Za-z0-9_+#.-]*)([^`\r\n]*?)[ \t]*\r?$/;
const CLOSE_FENCE = /^ {0,3}(`{3,})[ \t]*\r?$/;

/** `path="src/App.jsx"`, `path=index.html`, and the same for `title`. */
const ATTR = /\b(path|file|file_?name|title)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gi;

const SOURCE =
  /\.(?:html?|css|s[ac]ss|less|[cm]?jsx?|[cm]?tsx?|json|md|markdown|txt|svg|xml|csv|tsv|ya?ml|toml|ini|py|ipynb|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sql|sh|ps1|bat|vue|svelte|astro|mmd|lua|dart|scala|graphql|proto|tex|conf)$/i;
/** "### Node.js" above some code is a heading about it, not its name. */
export const PRODUCT =
  /^(?:node|next|nuxt|vue|react|express|three|d3|chart|p5|ember|backbone|alpine|moment|day|nest|solid|anime|matter|tone|discord|electron|angular|pixi|babylon|phaser|tensorflow|plotly|leaflet|marked|highlight|prism|swiper)\.js$/i;

/** A name in a place that was not made for one, so it has to look like a source file. */
export function sourceName(raw: string | undefined): string | undefined {
  const p = validFencePath((raw ?? "").replace(/^\.?\//, ""));
  return p && SOURCE.test(p) ? p : undefined;
}
/**
 * A path a fence is allowed to name.
 *
 * Strict on purpose. The info string is a free-text field that already carries
 * other conventions in the wild — Shiki writes ` ```js {1,3-4} `, some tools
 * write ` ```ts twoslash ` — and a loose parser would turn one of those into a
 * file. Anything that is not obviously a relative path is ignored, which leaves
 * the block behaving exactly as it does today.
 *
 * Traversal is rejected here as well as by `resolveConfinedPath` later. This is
 * a filter, not the boundary; the boundary still runs.
 *
 */
export function validFencePath(raw: string): string | undefined {
  const p = raw.trim();
  if (!p || p.length > 200) return undefined;
  if (p.startsWith("/") || p.includes("\\") || p.includes(":")) return undefined;
  if (!/^[A-Za-z0-9._\-/]+$/.test(p)) return undefined;
  const segs = p.split("/");
  if (segs.some((s) => s === "" || s === "." || s === "..")) return undefined;
  // A path with no extension is far more likely to be a stray word than a file.
  if (!/\.[A-Za-z0-9]+$/.test(p)) return undefined;
  return p;
}

/** Pull a name and a title out of a fence's info string. Unknown tokens ignored. */
export function parseFenceInfo(info: string): Pick<RawBlock, "path" | "near" | "titleAttr"> {
  if (!info) return {};
  const out: Pick<RawBlock, "path" | "near" | "titleAttr"> = {};
  for (const m of info.matchAll(ATTR)) {
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    if (m[1].toLowerCase() !== "title") {
      const p = validFencePath(value);
      if (p) out.path ??= p;
    } else if (sourceName(value)) out.near = sourceName(value);
    else if (value.trim()) out.titleAttr = value.trim().slice(0, 120);
  }
  // On its own, as in ```css styles.css
  const first = info.replace(ATTR, " ").trim().split(/\s+/)[0];
  const near = out.path ? undefined : (out.near ?? sourceName(first));
  if (near) out.near = near;
  return out;
}

/** ```css:styles.css and ```src/App.jsx, where a language should be. */
function parseHead(word: string, rest: string): { lang: string } & Pick<RawBlock, "path" | "near" | "titleAttr"> {
  const lang = word.toLowerCase();
  const joined = /^[:/][^\s]*/.exec(rest)?.[0] ?? "";
  const info = parseFenceInfo(rest.slice(joined.length).trim());
  if (info.path) return { lang, ...info };
  if (joined.startsWith(":")) {
    const near = sourceName(joined.slice(1));
    return { lang, ...info, ...(near ? { near } : {}) };
  }
  const near = sourceName(word + joined);
  return near ? { lang: near.split(".").pop()!.toLowerCase(), ...info, near } : { lang, ...info };
}

const COMMENT = /^\s*(?:\/\/|\/\*+|#(?!!)|<!--|--)/;
/** What a comment is drawn with, before and after its words. */
const DRAWING = /^[\s/*#<!=~+|-]+|[\s/*#>=~+|-]+$/g;
const NAMED = /^(?:(?:file(?:name)?|path)\s*:\s*)?([\w./-]+)(?:\s*(?:[–—:(]|-+\s).{0,140})?$/i;

/** The name in the comment a file begins with: alone, before what it is for, or under a line of signs. */
function nameInside(code: readonly string[]): string | undefined {
  if (!COMMENT.test(code[0] ?? "")) return undefined;
  const words = code.slice(0, 3).map((l) => l.replace(DRAWING, "").trim());
  return sourceName(NAMED.exec(words.find(Boolean) ?? "")?.[1]);
}
const ALONE = /^(?:(?:file(?:name)?|path)\s*:?\s*)?([\w./-]+)\s*(?:\([^)]{0,80}\))?\s*:?(?:\s*[–—-]\s.{0,100})?$/i;
const TOLD = /\b(?:save|saved|put|paste|create|called|named)\b[^.]{0,60}?\s([\w./-]+)\s*:?$/i;

/** The name in the line above a block: a heading, an item of a list, or "Save it as rename.py:". */
function nameAbove(line: string): string | undefined {
  const bare = line
    .replace(/[*`"'“”]/g, "")
    .replace(/^[\s>#+-]*(?:\d+[.)]\s*)?/, "")
    .trim();
  return sourceName(ALONE.exec(bare)?.[1]) ?? sourceName(TOLD.exec(bare)?.[1]);
}

const SAME: Record<string, string> = { javascript: "js", mjs: "js", cjs: "js", node: "js", typescript: "ts", react: "jsx", python: "py", python3: "py", markdown: "md", htm: "html", yml: "yaml", shell: "sh", bash: "sh", zsh: "sh", powershell: "ps1", rust: "rs", golang: "go", ruby: "rb", csharp: "cs", "c++": "cpp", kotlin: "kt", mermaid: "mmd", plaintext: "txt", text: "txt" };
const family = (s: string) => SAME[s] ?? s;
const extOf = (path: string) => family(path.split(".").pop()!.toLowerCase());
/** Whether a block in this language can be that file. */
const fits = (path: string, lang: string) => !lang || extOf(path) === family(lang) || (/^[jt]sx?$/.test(extOf(path)) && /^[jt]sx?$/.test(family(lang)));

/**
 * Split a message into its fenced code blocks.
 *
 * Line-based rather than one big regex: the closing fence has to be matched
 * against the opening one's length, and an unterminated block has to be
 * reported rather than skipped. Neither is expressible in the old pattern.
 */
export function scanFences(content: string): RawBlock[] {
  const lines = content.split("\n");
  const offsets: number[] = [];
  let at = 0;
  for (const line of lines) {
    offsets.push(at);
    at += line.length + 1; // +1 for the "\n" that split consumed
  }

  const out: RawBlock[] = [];
  let i = 0;
  /** The line the last block ended on. */
  let after = -1;
  while (i < lines.length) {
    const open = OPEN_FENCE.exec(lines[i]);
    if (!open) {
      i++;
      continue;
    }
    const marker = open[1];
    const { lang, ...info } = parseHead(open[2], open[3] ?? "");
    const body: string[] = [];
    let j = i + 1;
    let closed = false;
    while (j < lines.length) {
      const close = CLOSE_FENCE.exec(lines[j]);
      if (close && close[1].length >= marker.length) {
        closed = true;
        break;
      }
      body.push(lines[j]);
      j++;
    }
    if (!info.path && !info.near) {
      let k = i - 1;
      while (k > after && !lines[k].trim()) k--;
      const near = [nameInside(body), k > after ? nameAbove(lines[k]) : undefined].find((p) => p && fits(p, lang));
      if (near) info.near = near;
    }
    out.push({
      lang,
      code: body.join("\n").trim(),
      start: offsets[i],
      end: closed ? offsets[j] + lines[j].length : content.length,
      closed,
      ...info,
    });
    // An unterminated block runs to the end of the message by definition, so
    // there is nothing after it to scan.
    after = j;
    i = closed ? j + 1 : lines.length;
  }
  return out;
}

// Prose is opted into by the language of the block. Deliberately explicit: an
// ordinary ```markdown block is still just a markdown block, and taking every
// one of them for a document would put a three-line example behind a card.
const SLIDE_LANGS = new Set(["slides", "slide", "deck", "presentation"]);
const DOC_LANGS = new Set(["document", "doc", "report", "sheet", "research"]);
const COMPONENT_LANGS = new Set(["jsx", "tsx", "react"]);

/** Drawn in the answer itself, where the words around them need them. */
const DRAWN = new Set(["chart", "visual", "mermaid"]);

const STARTS_A_PAGE = /^\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype html|<html[\s>])/i;
const IS_SVG = /^\s*<svg[\s>]/i;

/**
 * Something to keep, rather than an example in an explanation.
 *
 * A name in the place for it settles it. Without one it has to look whole: a
 * page from its first line on, or a component that is exported. "How do I
 * center a div?" is answered with five lines of HTML, and those belong in the
 * answer.
 */
function looksWhole(b: RawBlock): boolean {
  if (!b.code) return false;
  if (SLIDE_LANGS.has(b.lang) || DOC_LANGS.has(b.lang) || b.lang === "svg" || IS_SVG.test(b.code)) return true;
  const lines = b.code.split("\n").length;
  if (STARTS_A_PAGE.test(b.code)) return lines >= 15;
  if (COMPONENT_LANGS.has(b.lang)) return lines >= 40 || (lines >= 15 && /^\s*export\s+default\b/m.test(b.code));
  return b.lang === "html" && lines >= 40;
}

const NONE: readonly string[] = [];

/** Names one block of a reply, for a message that remembers some of them. */
export const blockKey = (f: Pick<ArtifactMatch, "path" | "code">) => `${f.path}#${f.code.length}`;

/** "The rest stays as it is", in a comment. */
const ELIDED = /(?:\/\/|\/\*|<!--|#)\s*\[?(?:\.{3}|…|(?:the )?(?:rest|existing|unchanged|remaining|same as|previous)\b)/i;

/**
 * A part of a file shown under its name, not the file.
 *
 * "Change this rule in styles.css", with eight lines of the three hundred it
 * has, must not leave a stylesheet of eight lines.
 */
export function isExcerpt(code: string, now: string): boolean {
  const lines = (s: string) => s.trim().split("\n").length;
  const had = lines(now);
  if (had < 12 || lines(code) >= had) return false;
  if (ELIDED.test(code) && !ELIDED.test(now)) return true;
  if (STARTS_A_PAGE.test(now)) return !STARTS_A_PAGE.test(code);
  return lines(code) * 4 < had;
}

/** What a page, a picture or a component calls itself. */
export function titleIn(path: string, code: string): string | undefined {
  const { kind } = fileKind(path);
  if (kind === "document" || kind === "slides") return documentTitle(code, "") || undefined;
  if (kind !== "html" && kind !== "svg" && kind !== "react") return undefined;
  const said =
    /<title[^>]*>\s*([^<]{2,80}?)\s*<\/title>/i.exec(code)?.[1] ??
    /<h1[^>]*>\s*([^<{]{2,80}?)\s*<\/h1>/i.exec(code)?.[1] ??
    /export\s+default\s+(?:async\s+)?(?:function|class)\s+([A-Z]\w+)/.exec(code)?.[1]?.replace(/([a-z\d])([A-Z])/g, "$1 $2");
  return said?.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim() || undefined;
}

/** What the block says it is, for one that has no name. */
function kindSaid(b: RawBlock): { kind: ArtifactType; lang: string } {
  if (SLIDE_LANGS.has(b.lang)) return { kind: "slides", lang: "markdown" };
  if (DOC_LANGS.has(b.lang)) return { kind: "document", lang: "markdown" };
  if (b.lang === "svg" || IS_SVG.test(b.code)) return { kind: "svg", lang: "svg" };
  if (COMPONENT_LANGS.has(b.lang)) return { kind: "react", lang: b.lang === "tsx" ? "tsx" : "jsx" };
  return { kind: "html", lang: "html" };
}

const HOME = "index.html";
const words = (s: string) => s.toLowerCase().match(/[a-z\d]{2,}/g) ?? [];
/** "book" and "booking", "price" and "prices". */
const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
/** How much some words are about a page: only about it, among other things, or not. */
function isAbout(said: string, page: string[], only: number): number {
  const has = words(said);
  if (!page.length || !page.every((w) => has.some((h) => alike(h, w)))) return 0;
  return has.length <= page.length + 1 ? only : 1;
}

/**
 * Which page of a site this is, when nobody said so.
 *
 * "Spoke & Chain, Prices" beside a menu with prices.html in it is that page.
 * Called index.html like every page without a name, it took the place of the
 * home page. What its title and heading are about counts most, then the link it
 * marks as the current one: a menu is often copied with the mark of the first.
 */
function pageIs(code: string, known: ReadonlySet<string>, taken: ReadonlySet<string>): string | undefined {
  const links = pagesFrom("", code);
  const parts = (/<title[^>]*>([^<]*)/i.exec(code)?.[1] ?? "").replace(/&\w+;/g, " ").split(/\s[–—|:·-]\s|[|–—]/);
  const heading = (/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(code)?.[1] ?? "").replace(/<[^>]*>|&\w+;/g, " ");
  let best: { path: string; sure: number } | undefined;
  for (const path of new Set([HOME, ...known, ...links.map((l) => l.path)])) {
    const own = words(path.split("/").pop()!.replace(/\.\w+$/, ""));
    const home = path === HOME;
    const sure =
      (home ? 1 : 0) +
      (links.some((l) => l.path === path && l.here) ? 2 : 0) +
      Math.max(...parts.map((p) => isAbout(p, home ? ["home"] : own, 3))) +
      isAbout(heading, home ? ["home"] : own, 2);
    if (sure > (best?.sure ?? 0)) best = { path, sure };
  }
  // Written twice, it is the same page. That takes more than a word in common.
  return best && best.path !== HOME && best.sure >= (taken.has(best.path) ? 3 : 2) ? best.path : undefined;
}

function nameOf(b: RawBlock, taken: ReadonlySet<string>, pages: ReadonlySet<string>): string {
  const { kind, lang } = kindSaid(b);
  const said =
    b.path ??
    (b.near && (kind === "slides" || kind === "document" || fileKind(b.near).kind === kind) ? b.near : undefined) ??
    (kind === "html" ? pageIs(b.code, pages, taken) : undefined);
  if (!said) {
    const path = defaultPath(kind, lang);
    // Two pages in one reply are two pages.
    for (let n = 2; ; n++) {
      const next = n === 2 ? path : path.replace(".", `-${n - 1}.`);
      if (!taken.has(next)) return next;
    }
  }
  if ((kind !== "slides" && kind !== "document") || fileKind(said).kind === kind) return said;
  // Markdown, whatever it was called: a `report.docx` full of it would open in nothing.
  return said.replace(/(\.slides|\.deck)?\.[A-Za-z0-9]+$/i, "") + (kind === "slides" ? ".slides.md" : ".md");
}

interface Found {
  files: ArtifactMatch[];
  /** Blocks that go by the name of a file and are too little to be it. */
  shown: { path: string; code: string }[];
}

function find(content: string): Found {
  // What changed in a file is not the file.
  const blocks = scanFences(content).filter((b) => b.lang !== "diff" && b.lang !== "patch" && (b.path || !DRAWN.has(b.lang)));
  const files = new Map<RawBlock, ArtifactMatch>();
  const taken = new Set<string>();
  /** The pages that those written so far lead to. Never those of a later one: a name once given stays. */
  const pages = new Set<string>();
  const take = (b: RawBlock, path: string) => {
    files.set(b, toFile(b, path));
    taken.add(path);
    if (files.get(b)!.type === "html") for (const l of pagesFrom(path, b.code)) pages.add(l.path);
  };
  for (const b of blocks) if (b.path || looksWhole(b)) take(b, nameOf(b, taken, pages));
  const sure = files.size;

  const wanted = () => [...files.values()].filter((f) => f.type === "html").flatMap((f) => linkedFrom(f.path, f.code)).filter((p) => !taken.has(p));
  const shown: Found["shown"] = [];
  const rest = blocks.filter((b) => !files.has(b));
  for (const b of rest) {
    if (!b.near || !fits(b.near, b.lang)) continue;
    const lines = b.code.split("\n").length;
    if (wanted().includes(b.near) || (!PRODUCT.test(b.near) && (lines >= 15 || (sure > 0 && lines >= 3)))) take(b, b.near);
    else if (b.code) shown.push({ path: b.near, code: b.code });
  }
  // Without any name it is what the page beside it is missing.
  for (const b of rest) {
    if (files.has(b) || !b.lang || (b.near && fits(b.near, b.lang))) continue;
    const path = wanted().find((p) => fits(p, b.lang));
    if (path) take(b, path);
  }
  return { files: blocks.flatMap((b) => files.get(b) ?? []), shown };
}

function toFile(b: RawBlock, path: string): ArtifactMatch {
  const { kind, lang } = fileKind(path);
  return {
    type: kind,
    lang,
    code: b.code,
    // What the model called it, what it calls itself, and only then its name.
    title: b.titleAttr || titleIn(path, b.code) || path,
    complete: b.closed,
    start: b.start,
    end: b.end,
    path,
  };
}

// Asked for the whole message on every flush while it is written (~48ms), and
// for the whole thread again on a redraw. A pure function of a string, so
// nearly every call repeats one already answered. Bounded, oldest out first.
const known = new Map<string, Found>();
const KNOWN_MAX = 200;
const NOTHING: Found = { files: [], shown: [] };

function look(content: string): Found {
  if (!content.includes("```")) return NOTHING;
  const had = known.get(content);
  if (had) return had;
  const found = find(content);
  if (known.size >= KNOWN_MAX) known.delete(known.keys().next().value!);
  known.set(content, found);
  return found;
}

/** Every file in a text, in the order they were written. */
export const filesIn = (content: string): ArtifactMatch[] => look(content).files;

/** A few lines under the name of a file, which stay in the answer: "In styles.css, change this". */
export const shownIn = (content: string): Found["shown"] => look(content).shown;

/**
 * The text without its files.
 *
 * The conversation shows a card for them: six hundred lines of source between
 * two sentences is not something anyone reads. What the model says around them
 * is the part worth reading, and stays.
 */
export function withoutFiles(content: string, excerpts: readonly string[] = NONE): string {
  const files = filesIn(content).filter((f) => !excerpts.includes(blockKey(f)));
  return files.length ? joinAround(content, files) : content;
}

/** The text with some of its files put differently. `null` leaves one as it is. */
export function replaceFiles(content: string, by: (file: ArtifactMatch) => string | null): string {
  let out = content;
  for (const f of [...filesIn(content)].reverse()) {
    const text = by(f);
    if (text !== null) out = out.slice(0, f.start) + text + out.slice(f.end);
  }
  return out;
}

/** Take several ranges out, back to front so earlier offsets stay valid. */
function joinAround(content: string, ranges: { start: number; end: number }[]): string {
  let out = content;
  for (const r of [...ranges].sort((a, b) => b.start - a.start)) {
    const before = out.slice(0, r.start).replace(/\s+$/, "");
    const after = out.slice(r.end).replace(/^\s+/, "");
    out = before && after ? `${before}\n\n${after}` : before || after;
  }
  return out.trim();
}
