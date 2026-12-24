/** Putting what was found in order. Pure, so it can be tested without a page. */

export interface Found {
  id: string;
  title: string;
  /** Quiet, under or beside the title. */
  note?: string;
  /** What else it answers to: a maker, a tag. Never shown. */
  also?: string;
}

/** 0 is no match. The start of the name beats the start of a word, which beats the middle of one. */
export function score(query: string, f: Pick<Found, "title" | "also">): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const title = f.title.toLowerCase();
  if (title === q) return 100;
  if (title.startsWith(q)) return 80;
  const words = q.split(/\s+/);
  const all = `${title} ${f.also?.toLowerCase() ?? ""}`;
  if (!words.every((w) => all.includes(w))) return 0;
  const starts = words.filter((w) => all.split(/[^\p{L}\p{N}.]+/u).some((x) => x.startsWith(w))).length;
  return 20 + (30 * starts) / words.length + (title.includes(q) ? 20 : 0);
}

/** The best `most` of them, in the order given where they are equally good. */
export function best<T extends Found>(query: string, items: readonly T[], most: number): T[] {
  return items
    .map((item, i) => ({ item, i, s: score(query, item) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, most)
    .map((x) => x.item);
}
