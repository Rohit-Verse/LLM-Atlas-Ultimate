import { resolveSpecifier, type FileMap } from "./page-files";
import { LIBRARY_TITLES, fontFiles, isRemote, libraryFile, packageAt, type Wanted } from "./page-libs";

/**
 * The styles and pictures of a page that runs without a network.
 *
 * Pure, like everything a page is put together with, so what the person sees
 * and what the hidden check tries out are the same document.
 */

/** What putting a page together finds out about it on the way. */
export interface PageNotes {
  /** Things that are missing and that the model can make. */
  warnings: Set<string>;
  /** Libraries something asked for. */
  libraries: Wanted[];
  /** Fonts and icons, as files of the runtime. */
  runtime: Set<string>;
}

export const pageNotes = (): PageNotes => ({ warnings: new Set(), libraries: [], runtime: new Set() });

/** Said about something on the web that is not here. */
export const notHere = (from: string, what: string, address: string) =>
  `${from} loads the ${what} ${address.split(/[?#]/)[0]}, which is not available: a page runs without a network. ` +
  (what === "script" ? `These libraries are there, by a script tag from a CDN or an import: ${LIBRARY_TITLES.join(", ")}. Use one of them or write that part yourself.` : "Write the styles yourself.");

/** Said about a file of the page that nobody has written. It names both ways out: "not found" alone does not say which is meant. */
export const notWritten = (from: string, what: string, path: string) => `${from} uses the ${what} ${path}, which does not exist yet. Create that file, or take the reference out of ${from}.`;

// ── Pictures ────────────────────────────────────────────────────────────────

/** Without quotes or brackets in it, so it can stand between any, and in a bare `url(…)`. */
const svgUri = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

/** A file of the project as a picture, or null when it is not one. */
export const pictureOf = (path: string, code: string) => (/\.svg$/i.test(path) ? svgUri(code) : null);

/** Hills in one hue, for a picture that would come from the web. `{h}` is the hue. */
const HILLS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice"><path fill="hsl({h} 26% 82%)" d="M0 0h800v500H0z"/><circle cx="590" cy="150" r="52" fill="hsl({h} 44% 93%)"/><path fill="hsl({h} 22% 70%)" d="M0 330q130-120 270-50t260-30 270 40v210H0z"/><path fill="hsl({h} 24% 58%)" d="M0 400q170-100 330-30t270-20 200 30v120H0z"/><path fill="hsl({h} 28% 45%)" d="M0 460q190-70 400-20t400-20v80H0z"/></svg>`;
/** And for one of a person. */
const PERSON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="hsl({h} 26% 82%)" d="M0 0h100v100H0z"/><circle cx="50" cy="40" r="18" fill="hsl({h} 28% 52%)"/><path fill="hsl({h} 28% 52%)" d="M14 100c2-24 18-34 36-34s34 10 36 34z"/></svg>`;
export const PERSON_ADDRESS = "avatar|pravatar|randomuser|portrait|profile|people|person|face|headshot";

/** For the frame, which makes the same pictures for what a script puts on the page. */
export const STAND_IN = { hills: svgUri(HILLS), person: svgUri(PERSON) };

/** What stands in for a picture from the web. The same address always gives the same one. */
export function standInFor(address: string): string {
  let h = 0;
  for (let i = 0; i < address.length; i++) h = (h * 31 + address.charCodeAt(i)) % 360;
  return (new RegExp(PERSON_ADDRESS, "i").test(address) ? STAND_IN.person : STAND_IN.hills).replaceAll("%7Bh%7D", String(h));
}

// ── Styles ──────────────────────────────────────────────────────────────────

/** Written for Tailwind: it has to compile this. */
export const isTailwindCss = (css: string) => /@tailwind\b|@apply\b|@theme\b|@import\s+["']tailwindcss/.test(css);
/** Written for its fourth version, which is configured in CSS. */
export const isTailwind4 = (css: string) => /@theme\b|@import\s+["']tailwindcss|@custom-variant\b|@utility\b/.test(css);

const IMPORT = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)|"([^"]*)"|'([^']*)')([^;]*);?/g;
const URL_VALUE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')]*?))\s*\)/g;
const isFont = (address: string) => /\.(woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(address);

/** One stylesheet of a page, with what it imports and the pictures it names put into it. */
export function pageCss(path: string, css: string, files: FileMap, notes: PageNotes, open: readonly string[] = []): string {
  const whole = css.replace(IMPORT, (rule, a, b, c, d, e, when: string) => {
    const address = (a ?? b ?? c ?? d ?? e ?? "").trim();
    if (address === "tailwindcss" || address.startsWith("tailwindcss/")) return rule;
    const fonts = fontFiles(address);
    if (fonts) {
      for (const f of fonts) notes.runtime.add(f);
      return "";
    }
    if (isRemote(address)) {
      const want = packageAt(address);
      const file = want && libraryFile(want, "style");
      if (file) notes.runtime.add(file);
      else notes.warnings.add(notHere(path, "stylesheet", address));
      return "";
    }
    const target = resolveSpecifier(path, /^[./]/.test(address) ? address : `./${address}`, files);
    if (!target) {
      notes.warnings.add(notWritten(path, "stylesheet", address));
      return "";
    }
    if (target === path || open.includes(target)) return "";
    const inner = pageCss(target, files.get(target) ?? "", files, notes, [...open, path]);
    return when.trim() ? `@media ${when.trim()} {\n${inner}\n}` : inner;
  });
  return whole.replace(URL_VALUE, (value, a, b, c) => {
    const address = (a ?? b ?? c ?? "").trim();
    if (!address || /^(data|blob):|^#/i.test(address) || isFont(address)) return value;
    if (isRemote(address)) return `url("${standInFor(address)}")`;
    const target = resolveSpecifier(path, /^[./]/.test(address) ? address : `./${address}`, files);
    const picture = target && pictureOf(target, files.get(target) ?? "");
    return picture ? `url("${picture}")` : value;
  });
}

/** Styles as they go into a page. */
export const styleTag = (css: string, from: string, attributes = "") =>
  `<style${isTailwindCss(css) ? ' type="text/tailwindcss"' : ""} data-from="${from}"${attributes}>\n${css.replace(/<\/(style)/gi, "<\\/$1")}\n</style>`;
