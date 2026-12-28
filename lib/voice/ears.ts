/**
 * Which language was spoken, told from what several listeners made of it.
 *
 * A browser's recogniser knows one language at a time and cannot say that it is
 * hearing another: given Bengali, the English one writes English words that
 * sound alike. So one listens for each language, all at once, and the one whose
 * language it was is the one that wrote a sentence. How sure they say they are
 * does not tell: the Hindi one is always sure. What tells is how much of the
 * sentence was heard, whether its words and letters go together in that
 * language, and all of that against how the same listener writes when it is not
 * its language.
 *
 * Measured on 2026-12-29 in Chrome, on 80 recordings of four seconds that it had
 * not learned from, among ten languages: right 66 times, and 51 of the 52 times
 * it was sure. The data is made by `scripts/voice-ears.mjs`.
 *
 * No imports with aliases here: the script runs this file as it is.
 */

/** Languages a listener is opened for. Chrome has none for Odia and Assamese, and spoken Urdu is written as Hindi unless Urdu is chosen. */
export const EARS = ["en", "hi", "bn", "mr", "te", "ta", "gu", "kn", "ml", "pa"] as const;
export type Ear = (typeof EARS)[number];

/** What one listener wrote down. */
export interface Heard {
  text: string;
  /** 0 to 1, of its surest finished piece. */
  sure: number;
  /** It has finished at least one piece, and is not still guessing. */
  final: boolean;
}

export interface EarsData {
  /** For each language: how many words it was learned from, its words by how common they are, and runs of three letters likewise. */
  langs: Record<string, { n: number; w: string[]; g: string[] }>;
  /** For each language and trait: the middle and the spread when another language is spoken. */
  habit: Record<string, [number, number][]>;
  weights: number[];
}

interface Knows {
  n: number;
  words: Map<string, number>;
  runs: Map<string, number>;
  /** How often the first two letters of a run were seen at all. */
  before: Map<string, number>;
}
export interface Ears {
  knows: Record<string, Knows>;
  habit: EarsData["habit"];
  weights: number[];
}

const RUN = 3;

export function openEars(data: EarsData): Ears {
  const knows: Ears["knows"] = {};
  for (const [code, l] of Object.entries(data.langs)) {
    const words = new Map<string, number>();
    const runs = new Map<string, number>();
    const before = new Map<string, number>();
    l.w.forEach((list, level) => list && list.split(" ").forEach((w) => words.set(w, 2 ** level)));
    l.g.forEach((list, level) => {
      const c = [...list];
      for (let i = 0; i + RUN <= c.length; i += RUN) {
        runs.set(c.slice(i, i + RUN).join(""), 2 ** level);
        const first = c[i] + c[i + 1];
        before.set(first, (before.get(first) ?? 0) + 2 ** level);
      }
    });
    knows[code] = { n: l.n, words, runs, before };
  }
  return { knows, habit: data.habit, weights: data.weights };
}

export const wordsOf = (text: string): string[] =>
  text
    .normalize("NFC")
    .toLowerCase()
    .match(/(?:[\p{L}\p{M}\p{N}']|\u200c|\u200d)+/gu) ?? [];

export function runsOf(words: readonly string[]): string[] {
  const c = [...` ${words.join(" ")} `];
  return Array.from({ length: Math.max(0, c.length - RUN + 1) }, (_, i) => c.slice(i, i + RUN).join(""));
}

/** The sign that takes the vowel off a letter, in each script. */
const NO_VOWEL = /\u094d|\u09cd|\u0acd|\u0bcd|\u0c4d|\u0ccd|\u0d4d|\u0a4d/g;

/** Syllables, about: letters do not compare between scripts. */
const syllables = (word: string, code: string): number =>
  Math.max(1, code === "en" ? (word.match(/[aeiouy]+/g)?.length ?? 0) : (word.match(/\p{L}/gu)?.length ?? 0) - (word.match(NO_VOWEL)?.length ?? 0));

const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);

/** Length, known part, how well letters and words fit, sureness, finished, words. */
export function traits(ears: Ears, code: string, h: Heard): number[] {
  const k = ears.knows[code];
  const words = wordsOf(h.text);
  const runs = runsOf(words);
  const long = words.map((w) => syllables(w, code));
  return [
    sum(long),
    sum(words.map((w, i) => (k.words.has(w) ? long[i] : 0))),
    words.length ? sum(runs.map((r) => Math.log(((k.runs.get(r) ?? 0) + 0.1) / ((k.before.get(r.slice(0, [...r][0].length + [...r][1].length)) ?? 0) + 10)))) / runs.length : -5,
    words.length ? sum(words.map((w) => Math.log(((k.words.get(w) ?? 0) + 0.05) / k.n))) / words.length : -13,
    h.final ? h.sure : 0.3,
    h.final ? 1 : 0,
    words.length,
  ];
}

const NOTHING: Heard = { text: "", sure: 0, final: false };

/** One row of numbers for each language: its traits against its habit, its part of the longest, and which it is. */
export function rows(ears: Ears, heard: Partial<Record<string, Heard>>, codes: readonly string[] = EARS): number[][] {
  const of = codes.map((c) => traits(ears, c, heard[c] ?? NOTHING));
  const longest = Math.max(1, ...of.map((t) => t[0]));
  return of.map((t, i) => [
    ...t.map((v, j) => (v - ears.habit[codes[i]][j][0]) / ears.habit[codes[i]][j][1]),
    t[0] / longest,
    t[1] / longest,
    ...EARS.map((e) => (e === codes[i] ? 1 : 0)),
  ]);
}

export interface Guess {
  code: Ear;
  /** 0 to 1, all of them together 1. */
  chance: number;
}

/** From here on it was right 51 times out of 52. */
export const SURE = 0.7;

/**
 * The languages it may have been, likeliest first. `likely` adds what is known
 * beside the sound: the language of the last turn, those of the browser.
 */
export function whichLanguage(ears: Ears, heard: Partial<Record<string, Heard>>, likely: Partial<Record<string, number>> = {}): Guess[] {
  const codes = EARS.filter((c) => heard[c]?.text.trim());
  if (!codes.length) return [];
  const points = rows(ears, heard, codes).map((r, i) => sum(r.map((v, j) => v * ears.weights[j])) + (likely[codes[i]] ?? 0));
  const most = Math.max(...points);
  const share = points.map((p) => Math.exp(p - most));
  const all = sum(share);
  return codes.map((code, i) => ({ code, chance: share[i] / all })).sort((a, b) => b.chance - a.chance);
}
