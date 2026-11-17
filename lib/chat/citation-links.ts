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

const MARKER = /\[(\d{1,3})\]/g;

/**
 * Whether the marker at `at` is a citation rather than link syntax. Not one if
 * it is escaped, an image, a link's text (`[1](…)`), a definition (`[1]: …`),
 * or the reference half of `[text][1]` — though `[1][2]` is two citations.
 */
function isCitation(seg: string, at: number, len: number): boolean {
  const before = seg[at - 1];
  const after = seg[at + len];
  if (after === "(" || after === ":") return false;
  if (before === "\\" || before === "!") return false;
  if (before === "]") return /\[\d{1,3}\]$/.test(seg.slice(0, at));
  return true;
}

function rewriteLine(line: string, count: number): string {
  // Split on inline code so `arr[1]` inside backticks is untouched.
  return line
    .split(/(`+[^`]*`+)/)
    .map((seg, i) =>
      i % 2 === 1
        ? seg
        : seg.replace(MARKER, (m, n: string, at: number) => {
            const k = Number(n);
            return k >= 1 && k <= count && isCitation(seg, at, m.length)
              ? `[${n}](${CITE_PREFIX}${n})`
              : m;
          }),
    )
    .join("");
}

export function linkCitations(markdown: string, count: number): string {
  if (count < 1 || !markdown.includes("[")) return markdown;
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
      return fence ? line : rewriteLine(line, count);
    })
    .join("\n");
}

/** `#cite-3` → 3; anything else → null. */
export function citationIndex(href: string | undefined): number | null {
  if (!href?.startsWith(CITE_PREFIX)) return null;
  const n = Number(href.slice(CITE_PREFIX.length));
  return Number.isInteger(n) && n > 0 ? n : null;
}
