/**
 * Split markdown into blocks that can each be rendered on their own.
 *
 * A reply re-renders every ~48 ms while it streams, and parsing the whole of it
 * each time makes a long answer slower the longer it gets. Split into blocks,
 * every block but the last is unchanged between flushes and can be memoised,
 * so only the tail is parsed again.
 *
 * The split must never change what is rendered, so it is conservative: it only
 * breaks at a blank line, and never where the text on either side could belong
 * to the same construct — inside a code fence or a `$$` math block, within a
 * list, an indented continuation, a table or a block quote.
 */

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^\s{0,3}([-*+]|\d{1,9}[.)])\s/;
const INDENTED = /^(\s{2,}|\t)\S/;
const TABLE_ROW = /^\s*\|/;
const QUOTE = /^\s{0,3}>/;
const MATH_FENCE = /^\s*\$\$/;

/** Lines that may continue the block above them across a blank line. */
function continues(line: string): boolean {
  return LIST_ITEM.test(line) || INDENTED.test(line) || TABLE_ROW.test(line) || QUOTE.test(line);
}

/** A link or a footnote that is explained elsewhere in the text, and markup that runs on over blank lines. */
const REACHES_FAR = /^\s{0,3}(?:[-*+>]\s+)?\[[^\]\n]+\]:|<!--|<!\[CDATA\[|<\?|<![a-z]|<(?:pre|script|style|textarea)\b/im;

/** Whether every block of a finished text means the same on its own as it does in the whole. */
export const canSplit = (text: string): boolean => !REACHES_FAR.test(text);

export function splitMarkdownBlocks(text: string): string[] {
  const lines = text.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  let inMath = false;
  /** The last non-blank line of the current block. */
  let lastContent = "";

  const close = () => {
    const block = current.join("\n");
    if (block.trim()) blocks.push(block);
    current = [];
    lastContent = "";
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (fence) {
      current.push(line);
      const m = line.match(FENCE);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim()) {
        fence = null;
      }
      lastContent = line;
      continue;
    }
    if (inMath) {
      current.push(line);
      if (MATH_FENCE.test(line)) inMath = false;
      lastContent = line;
      continue;
    }

    if (line.trim() === "") {
      // A boundary candidate. Break only if neither side can carry on the other.
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === "") j++;
      const next = lines[j];
      // A list, table or quote only carries on across a blank line into another
      // line of the same kind; a plain line on either side ends it.
      const safe =
        current.length > 0 &&
        next !== undefined &&
        !(continues(lastContent) && continues(next));
      if (safe) {
        // Blank lines belong to neither block; the shared wrapper spaces them.
        close();
        i = j - 1;
        continue;
      }
      current.push(line);
      continue;
    }

    const f = line.match(FENCE);
    if (f) fence = f[1];
    // An opening `$$`; a one-line `$$x$$` closes itself.
    else if (MATH_FENCE.test(line) && !/^\s*\$\$.*\S.*\$\$\s*$/.test(line)) inMath = true;
    current.push(line);
    lastContent = line;
  }
  close();
  return blocks;
}
