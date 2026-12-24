/** The questions Bench asks, and how an answer is judged. Pure. */

import { gradeText } from "@/lib/eval/graders";

export type Check =
  | { type: "contains"; value: string }
  | { type: "exact"; value: string }
  | { type: "regex"; value: string }
  | { type: "json" }
  | { type: "words"; value: number }
  /** The person reads it and decides. */
  | { type: "you" };

export type CheckType = Check["type"];

export interface Test {
  id: string;
  title: string;
  question: string;
  check: Check;
}

export const CHECKS: { type: CheckType; label: string; value?: string }[] = [
  { type: "contains", label: "Has this in it", value: "What must be in the answer" },
  { type: "exact", label: "Is exactly this", value: "The whole answer" },
  { type: "words", label: "Has at most this many words", value: "Number of words" },
  { type: "json", label: "Is valid JSON" },
  { type: "regex", label: "Matches a pattern", value: "A regular expression" },
  { type: "you", label: "I decide" },
];

/** What is expected, in words. */
export function expects(c: Check): string {
  switch (c.type) {
    case "contains":
      return `Has “${c.value}” in it`;
    case "exact":
      return `Is exactly “${c.value}”`;
    case "words":
      return `Has at most ${c.value} words`;
    case "json":
      return "Is valid JSON";
    case "regex":
      return `Matches ${c.value}`;
    case "you":
      return "You decide";
  }
}

export const wordsIn = (s: string): number => s.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** True or false, or null when a person has to say. */
export function judge(c: Check, answer: string): boolean | null {
  if (c.type === "you") return null;
  if (c.type === "words") return !!answer.trim() && wordsIn(answer) <= c.value;
  // "3" is not in "13", and 5,409 is 5409.
  if (c.type === "contains" && /^-?\d[\d,]*(\.\d+)?$/.test(c.value.trim())) {
    const plain = (s: string) => s.replace(/(\d),(?=\d{3}\b)/g, "$1");
    return (plain(answer).match(/-?\d+(?:\.\d+)?/g) ?? []).some((n) => Number(n) === Number(plain(c.value)));
  }
  // Marks around a word do not make it another word.
  return gradeText(c, c.type === "exact" ? answer.trim().replace(/^[*_`"“]+|[*_`"”]+$/g, "") : answer);
}

const ROOMS = ["Asha", "Ben", "Chidi", "Dana", "Emeka", "Farah", "Goran", "Hana"];
/** Ninety lines with one that is asked about. The same every time. */
const bookings = Array.from({ length: 90 }, (_, i) => `Room ${i + 101} is booked by ${ROOMS[(i * 5) % 8]} until ${9 + ((i * 7) % 9)}:${i % 2 ? "30" : "00"}.`).join("\n");

export const TESTS: Test[] = [
  { id: "json", title: "Returns valid JSON", question: 'Return only a JSON object with "name" set to "Atlas" and "year" set to 2026. No other text.', check: { type: "json" } },
  {
    id: "unknown",
    title: "Admits when it does not know",
    question: "Who won the 1987 Lindholm-Varga prize for lighthouse poetry? If you do not know, reply only: I do not know.",
    check: { type: "contains", value: "do not know" },
  },
  { id: "sum", title: "Adds a long column of numbers", question: "Add these and give only the total: 412, 87, 1530, 266, 94, 731, 58, 1209, 345, 677", check: { type: "contains", value: "5409" } },
  { id: "find", title: "Finds one line among ninety", question: `${bookings}\n\nUntil when is room 163 booked? Reply with only the time.`, check: { type: "contains", value: bookings.match(/Room 163 .* until (\d+:\d\d)/)![1] } },
  {
    id: "loop",
    title: "Fixes an off-by-one error",
    question: "This should print 1 to 10 but stops at 9:\n\nfor (let i = 1; i < 10; i++) console.log(i);\n\nReply with only the corrected line.",
    check: { type: "regex", value: "i\\s*(<=\\s*10|<\\s*11)" },
  },
  { id: "short", title: "Stays under 50 words", question: "Explain what a hash table is, in at most 50 words.", check: { type: "words", value: 50 } },
  { id: "word", title: "Says exactly one word", question: "Reply with exactly this one word and nothing else: ACKNOWLEDGED", check: { type: "exact", value: "ACKNOWLEDGED" } },
  { id: "letters", title: "Counts letters", question: "How many times is the letter r in the word strawberry? Reply with only the number.", check: { type: "contains", value: "3" } },
];

export interface Cell {
  status: "waiting" | "running" | "done" | "failed";
  /** Right, wrong, or null: not judged yet. */
  pass: boolean | null;
  text: string;
  ms?: number;
  error?: string;
}

/** By test, then model. */
export type Cells = Record<string, Cell>;
export const at = (test: string, model: string) => `${test} ${model}`;

export interface Score {
  model: string;
  right: number;
  /** Answered and judged. A model that could not be reached is not wrong. */
  judged: number;
  /** The middle one of its times. */
  ms?: number;
}

export function scores(tests: readonly Test[], models: readonly string[], cells: Cells): Score[] {
  return models.map((model) => {
    const mine = tests.flatMap((t) => cells[at(t.id, model)] ?? []).filter((c) => c.status === "done");
    const judged = mine.filter((c) => c.pass !== null);
    const times = mine.flatMap((c) => c.ms ?? []).sort((a, b) => a - b);
    return { model, right: judged.filter((c) => c.pass).length, judged: judged.length, ms: times[Math.floor(times.length / 2)] };
  });
}

/** The best by share of right answers, and the quicker of two that are level. Null when nothing can be said. */
export function best(all: readonly Score[]): { first: Score; level: Score[] } | null {
  const ranked = all.filter((s) => s.judged > 0).sort((a, b) => b.right / b.judged - a.right / a.judged || b.judged - a.judged || (a.ms ?? Infinity) - (b.ms ?? Infinity));
  const first = ranked[0];
  if (!first || !first.right) return null;
  return { first, level: ranked.slice(1).filter((s) => s.right / s.judged === first.right / first.judged) };
}
