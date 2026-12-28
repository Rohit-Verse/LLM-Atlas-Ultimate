/**
 * How long a model may think before it starts, in tokens.
 *
 * Left alone, the free models draft a whole page in their thinking and then
 * write it out again: 87 seconds before the first line of a landing page. Told
 * to keep it to a thousand tokens they plan it, and start after about twelve.
 *
 * It is an upper end, so a simple question is not thought about for longer. It
 * holds for free models only, on providers that can be told (`lib/router`): how
 * long a model thinks that somebody pays for is their choice.
 */
export const THINKING = {
  /** Something is made: what matters is written, not thought. */
  building: 1_000,
  /** One step of a task. The next one thinks again, with more to go on. */
  step: 1_500,
  answering: 1_500,
  /** A word in passing: a title, a summary, a question beside a page. */
  aside: 500,
  /** None at all: a plain question, or a title. See `lib/chat/quick.ts`. */
  none: 0,
} as const;

export type Effort = "low" | "medium" | "high";

/** What somebody asked for goes before what suits the kind of work. No end is `undefined`. */
export function thinkingTokens(kind: keyof typeof THINKING, effort?: Effort): number | undefined {
  if (effort === "high") return undefined;
  if (effort === "medium") return 6_000;
  return effort === "low" ? Math.min(600, THINKING[kind]) : THINKING[kind];
}
