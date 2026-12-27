/**
 * Finding the passages of a project's files that a question is about.
 *
 * By the words in them (BM25), over the whole text, in memory: a few megabytes
 * take a fraction of a second, there is no index that can be out of date, and
 * it finds the exact name, number or clause a person asks for.
 */

import type { ProjectText } from "./files";

export interface Passage {
  file: string;
  /** Where it is in the file, as a person would say it. */
  where: string;
  /** Its first line, from 1, for reading on from there. */
  line: number;
  text: string;
  score: number;
}

const SIZE = 1_600;
const K1 = 1.4;
const B = 0.6;
/** How a PDF's pages are marked where they are read (`lib/chat/attachments.ts`). */
const PAGE = /^\[Page (\d+)\]$/;

const SMALL = new Set(
  "a an and are as at be but by can do does for from had has have how i if in into is it its me my no not of on or our so that the their them then there these they this to was we were what when where which who why will with you your about tell find say says said show give please".split(" "),
);

/** Rough, and the same for both sides: "policies" and "policy", "invoices" and "invoice", "pricing" and "prices". */
const stem = (w: string): string =>
  w
    .replace(/ies$/, "y")
    .replace(/(?<=.{3})(ing|ed|ly)$/, "")
    .replace(/(?<=.{2}[^s])s$/, "")
    .replace(/(?<=.{3})e$/, "");

/** Words as they are compared: no case, no accents, no plural and the like. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    const w = m[0];
    // Without spaces between words, as in Chinese or Japanese: two signs at a time.
    if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(w)) {
      for (let i = 0; i < Math.max(1, w.length - 1); i++) out.push(w.slice(i, i + 2));
      continue;
    }
    if (SMALL.has(w)) continue;
    out.push(w.length > 3 && /[a-z]/.test(w) ? stem(w) : w);
  }
  return out;
}

/** The file in pieces that end where a line ends, each knowing its page and line. */
export function passagesOf(file: ProjectText, size = SIZE): Omit<Passage, "score">[] {
  const out: Omit<Passage, "score">[] = [];
  const lines = file.text.split("\n");
  let page: string | null = null;
  let part: string[] = [];
  let length = 0;
  let from = 1;
  let at: string | null = null;
  const close = (to: number) => {
    const text = part.join("\n").trim();
    if (text) out.push({ file: file.name, where: at ? `page ${at}` : from === to ? `line ${from}` : `lines ${from} to ${to}`, line: from, text });
    part = [];
    length = 0;
  };
  const add = (text: string, n: number) => {
    if (!part.length) {
      from = n;
      at = page;
    }
    part.push(text);
    length += text.length + 1;
  };
  lines.forEach((line, i) => {
    const mark = PAGE.exec(line.trim());
    if (mark) {
      close(i);
      page = mark[1];
      return;
    }
    if (length && length + line.length > size) close(i);
    // One endless line, such as a file without breaks.
    for (let c = 0; c < Math.max(1, line.length); c += size) {
      if (c) close(i + 1);
      add(line.slice(c, c + size), i + 1);
    }
  });
  close(lines.length);
  return out;
}

const MOST_NAMED_PAGES = 12;

/** The pages a question names: "page 90", "p. 12", "pages 3 to 5", "the 2nd page". */
export function pagesNamed(query: string): number[] {
  const out: number[] = [];
  for (const m of query.matchAll(/(?:\bpages?|\bpp?\.)\s*((?:\d+(?:\s*(?:-|–|,|&|to|and|through)\s*(?=\d))?)+)|\b(\d+)(?:st|nd|rd|th) page\b/gi)) {
    if (m[2]) out.push(Number(m[2]));
    for (const [, from, , to] of (m[1] ?? "").matchAll(/(\d+)(\s*(?:-|–|to|through)\s*(\d+))?/gi)) {
      for (let n = Number(from); n <= Number(to ?? from) && out.length < MOST_NAMED_PAGES; n++) out.push(n);
    }
  }
  return [...new Set(out)].filter((n) => n > 0);
}

export function searchFiles(files: readonly ProjectText[], query: string, k = 6): Passage[] {
  const asked = [...new Set(wordsOf(query))];
  const pages = pagesNamed(query).map((n) => `page ${n}`);
  if (!asked.length) return [];
  const all = files.flatMap((f) => {
    const name = new Set(wordsOf(f.name.replace(/[._-]/g, " ")));
    return passagesOf(f).map((p) => {
      const words = wordsOf(p.text);
      const times = new Map<string, number>();
      for (const w of words) times.set(w, (times.get(w) ?? 0) + 1);
      return { p, name, times, length: words.length };
    });
  });
  if (!all.length) return [];
  const usual = all.reduce((n, d) => n + d.length, 0) / all.length || 1;
  const weight = new Map(
    asked.map((w) => {
      const n = all.filter((d) => d.times.has(w)).length;
      return [w, Math.log(1 + (all.length - n + 0.5) / (n + 0.5))];
    }),
  );
  return all
    .map(({ p, name, times, length }) => {
      let score = pages.includes(p.where) ? 100 : 0;
      for (const w of asked) {
        const t = times.get(w) ?? 0;
        if (t) score += (weight.get(w)! * t * (K1 + 1)) / (t + K1 * (1 - B + (B * length) / usual));
        // Its name says what the whole file is about.
        if (name.has(w)) score += 0.4;
      }
      return { ...p, score };
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
