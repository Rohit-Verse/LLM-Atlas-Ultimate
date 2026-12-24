import { closeGaps, GONE, replaceCitations } from "@/lib/chat/citation-links";
import type { WebSource } from "@/lib/chat/types";

/**
 * Citation integrity for research answers (spec §4.6).
 *
 * A research answer's whole value is that its claims are checkable. Two failure
 * modes destroy that, and both are things models do routinely:
 *
 *  1. **Citing a number that does not exist.** `[9]` when eight sources were
 *     retrieved. The marker looks authoritative and points at nothing.
 *  2. **Citing sources that were never used.** Twenty sources go in, the answer
 *     draws on four, and the UI shows twenty — implying corroboration that was
 *     never read.
 *
 * So the answer is reconciled against the list it was actually given: invalid
 * markers are removed, the cited sources are collected in order of first
 * appearance, and the markers are renumbered to match. What the user sees under
 * the answer is then exactly what the answer cites, in the order it cites them.
 *
 * Code is not part of any of this. An answer that looked something up and then
 * built it used to lose every `[0]` in its code, and the indentation with it.
 *
 * Pure and free of React so the rules can be tested directly.
 */

export interface ReconciledAnswer {
  /** The answer with markers renumbered and invalid ones removed. */
  text: string;
  /** What was said before it, treated the same. */
  before: string[];
  /** Only the sources actually cited, in order of first citation. */
  sources: WebSource[];
  /** Numbers the model used that did not exist. Reported, not hidden. */
  invalid: number[];
  /** True when the answer cited nothing at all. */
  uncited: boolean;
}

/** Every distinct citation number in `text`, in order of first appearance. */
export function citedNumbers(text: string): number[] {
  const seen = new Set<number>();
  replaceCitations(text, (ns) => {
    for (const n of ns) seen.add(n);
    return null;
  });
  return [...seen];
}

/**
 * Reconcile an answer with the sources it was given.
 *
 * Renumbering is deliberate rather than cosmetic: after dropping uncited sources
 * the original numbers no longer index the displayed list, so leaving them would
 * point every marker at the wrong entry — a worse outcome than not renumbering at
 * all. `before` is what the reply said between its steps: that is on screen too,
 * with the same list under it.
 */
export function reconcileCitations(
  answer: string,
  available: WebSource[],
  before: readonly string[] = [],
): ReconciledAnswer {
  const invalid = new Set<number>();
  /** Its number in the answer -> its number in the list, in order of first citation. */
  const renumber = new Map<number, number>();

  const settle = (part: string) => closeGaps(replaceCitations(part, (ns, { word }) => {
    // 1-indexed, as the context block presents them.
    const real = ns.filter((n) => n >= 1 && n <= available.length);
    // `items[0]` in a sentence is an index.
    if (!real.length && word) return null;
    for (const n of ns) {
      if (!real.includes(n)) invalid.add(n);
      else if (!renumber.has(n)) renumber.set(n, renumber.size + 1);
    }
    // One that points at nothing is removed outright. Rewriting it to a real
    // number would invent a citation the model never made.
    return real.length ? real.map((n) => `[${renumber.get(n)}]`).join("") : GONE;
  }));
  const led = before.map(settle);
  const text = settle(answer).trim();
  const keep = [...renumber.keys()];

  return {
    text,
    before: led,
    sources: keep.map((n) => available[n - 1]),
    invalid: [...invalid],
    uncited: keep.length === 0,
  };
}

/**
 * Warn when an answer's grounding looks thin.
 *
 * Advisory, shown to the user — never used to suppress or rewrite the answer.
 * The judgement of whether thin grounding matters belongs to the reader, who can
 * see the question; this function cannot.
 */
export function groundingWarning(r: ReconciledAnswer, searched: boolean): string | null {
  if (!searched) return null;
  if (r.uncited) {
    return "This answer cites none of the sources found. Treat it as unverified.";
  }
  if (r.invalid.length) {
    return `Removed ${r.invalid.length} citation${r.invalid.length === 1 ? "" : "s"} pointing at sources that were not retrieved.`;
  }
  return null;
}
