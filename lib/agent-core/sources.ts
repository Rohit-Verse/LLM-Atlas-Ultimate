/**
 * The sources of one turn.
 *
 * Each has one number, the same for the whole turn, whichever tool found it.
 * Every tool used to count from 1, so after a second search "[2]" stood for two
 * pages and the mark in the answer led to the wrong one.
 */
export interface Source {
  title: string;
  url: string;
  snippet: string;
}

/** One page however it was written: with or without the last slash or the place on it. */
const same = (url: string): string => (/^https?:/i.test(url) ? url.replace(/#.*$/, "") : url).replace(/\/$/, "");

export class SourceBook {
  /** In the order of their numbers. */
  readonly list: Source[] = [];
  private readonly at = new Map<string, number>();
  private readonly earlier = new Set<string>();

  constructor(known: readonly Source[] = []) {
    for (const s of known) this.number(s);
  }

  /** The number of something found in this turn. */
  number(s: Source): number {
    this.earlier.delete(same(s.url));
    return this.place(s);
  }

  /** The number of a source of an earlier answer. It may be cited again, but this turn did not find it. */
  recall(s: Source): number {
    const key = same(s.url);
    if (!this.at.has(key)) this.earlier.add(key);
    return this.place(s);
  }

  /** What this turn found itself. */
  get found(): Source[] {
    return this.list.filter((s) => !this.earlier.has(same(s.url)));
  }

  private place(s: Source): number {
    const key = same(s.url);
    const known = this.at.get(key);
    if (known) return known;
    this.list.push({ title: s.title, url: s.url, snippet: s.snippet });
    this.at.set(key, this.list.length);
    return this.list.length;
  }
}
