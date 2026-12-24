/**
 * Turn `[n]` citation markers into links the renderer can draw as chips.
 *
 * Answers cite sources as `[1]`, `[2]`. Rendered as text they are easy to miss
 * and lead nowhere. Rewritten to `[1](#cite-1)` they become links, and the
 * markdown renderer draws any `#cite-n` link as a chip with the source behind
 * it. Only numbers that have a source are rewritten; code is left alone, as is
 * anything that is already a link or a reference definition.
 */
export const CITE_PREFIX = "#cite-";

/** `[3]`, and `[1, 5, 8]`, which models write as often as `[1][5][8]`. With the space before it. */
const MARKER = /([ \t]*)\[(\d{1,3}(?:[ \t]*[,;][ \t]*\d{1,3})*)\]/g;

/**
 * Whether the marker at `at` is a citation rather than link syntax. Not one if
 * it is escaped, an image, a link's text (`[1](…)`), a definition (a line that starts with `[1]: …`),
 * or the reference half of `[text][1]` — though `[1][2]` is two citations.
 */
function isCitation(seg: string, at: number, len: number): boolean {
  const before = seg[at - 1];
  const after = seg[at + len];
  if (after === "(" || (after === ":" && !seg.slice(0, at).trim())) return false;
  if (before === "\\" || before === "!") return false;
  if (before === "]") return /\[\d{1,3}\]$/.test(seg.slice(0, at));
  return true;
}

/** What a citation becomes. Null leaves it as it is. `word`: it stands directly at a word, as an index would. */
type Rewrite = (numbers: number[], at: { word: boolean }) => string | null;

function rewriteLine(line: string, by: Rewrite): string {
  // Split on inline code so `arr[1]` inside backticks is untouched.
  return line
    .split(/(`+[^`]*`+)/)
    .map((seg, i) =>
      i % 2 === 1
        ? seg
        : seg.replace(MARKER, (m, space: string, list: string, from: number) => {
            const at = from + space.length;
            if (!isCitation(seg, at, m.length - space.length)) return m;
            const out = by(list.split(/[,;]/).map(Number), { word: /\w/.test(seg[at - 1] ?? "") });
            return out === null ? m : space + out;
          }),
    )
    .join("");
}

/** Every citation of a text put differently. Code, links and definitions hold none. */
export function replaceCitations(markdown: string, by: Rewrite): string {
  if (!markdown.includes("[")) return markdown;
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (f) {
        if (!fence) fence = f[1][0];
        else if (f[1][0] === fence) fence = null;
        return line;
      }
      return fence ? line : rewriteLine(line, by);
    })
    .join("\n");
}

/** Stands where a mark was, until the space around it is closed. */
export const GONE = "\u0000";

export const closeGaps = (text: string): string =>
  // eslint-disable-next-line no-control-regex -- the stand-in above
  text.replace(/[ \t]*\(\u0000+\)|[ \t]*\u0000(?:[ \t]+(?=[.,;:!?)]))?/g, "");

/** A text without its citations, for where the numbers would mean nothing. `items[0]` in a sentence is an index. */
export const withoutCitations = (markdown: string): string => closeGaps(replaceCitations(markdown, (_, { word }) => (word ? null : GONE)));

/** The space between a word and its citation, which must not become a line's end. Not after a list's or a heading's mark. */
const LOOSE = /(?<=[\p{L}\p{N}"'”’%])[ \t]+(?=\[\d+\]\(#cite-)/gu;

export const linkCitations = (markdown: string, count: number): string =>
  count < 1
    ? markdown
    : replaceCitations(markdown, (ns) => (ns.every((n) => n >= 1 && n <= count) ? ns.map((n) => `[${n}](${CITE_PREFIX}${n})`).join("") : null)).replace(LOOSE, "\u00a0");

/** `#cite-3` → 3; anything else → null. */
export function citationIndex(href: string | undefined): number | null {
  if (!href?.startsWith(CITE_PREFIX)) return null;
  const n = Number(href.slice(CITE_PREFIX.length));
  return Number.isInteger(n) && n > 0 ? n : null;
}
