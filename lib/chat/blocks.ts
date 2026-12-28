/**
 * What a reply can show besides text: live cards drawn from Atlas's own data.
 *
 * A tool that looked something up says which card shows it best. Models in a
 * card are kept as ids and read from the catalogue when the card is drawn, so
 * a price is never a model's guess and never out of date. Stories are kept
 * whole, because the feed has moved on by the time a chat is read again.
 */
import { z } from "zod";
import type { NewsArticle } from "@/lib/news/types";

const story = z.object({
  id: z.string(),
  title: z.string(),
  from: z.string(),
  url: z.string(),
  at: z.string(),
  image: z.string().optional(),
});
export type StoryCard = z.infer<typeof story>;

const card = z.discriminatedUnion("kind", [
  /** The best models, under a price the person can move. */
  z.object({
    kind: z.literal("ranking"),
    maxPrice: z.number().nullable(),
    license: z.enum(["open", "proprietary"]).nullable(),
    freeHere: z.boolean(),
  }),
  z.object({ kind: z.literal("model"), id: z.string() }),
  z.object({ kind: z.literal("compare"), ids: z.array(z.string()).min(2).max(8) }),
  /** What a month costs, at a volume the person can move. */
  z.object({
    kind: z.literal("cost"),
    ids: z.array(z.string()).min(1).max(8),
    perDay: z.number().positive(),
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    /** The part of the input that comes from a cache, from 0 to 1. */
    cached: z.number().min(0).max(1).default(0),
  }),
  z.object({ kind: z.literal("news"), stories: z.array(story).min(1).max(6) }),
]);
export type AnswerCard = z.infer<typeof card>;

/** A stored card, or null when it is not one this version can draw. */
export function asCard(value: unknown): AnswerCard | null {
  const r = card.safeParse(value);
  return r.success ? r.data : null;
}

export const storyOf = (a: NewsArticle): StoryCard => ({
  id: a.id,
  title: a.title,
  from: a.sourceName || a.host,
  url: a.url,
  at: a.undated ? "" : a.publishedAt,
  ...(a.image?.url ? { image: a.image.url } : {}),
});

/** One reply shows this many cards at most. More is a page, not an answer. */
const MOST = 3;

/** What a card says about models beside each other, one of them or several. */
const slot = (c: AnswerCard) => (c.kind === "model" ? "compare" : c.kind);

/**
 * The cards worth showing out of everything a reply looked up. Each keeps
 * whatever came with it, such as the call it came from.
 *
 * A model often looks twice before it answers. The last look of each kind is
 * the one the answer is about, and several single models read better side by
 * side than one under another.
 */
export function pickCards<T extends { card: AnswerCard }>(found: readonly T[]): T[] {
  const single = [...new Set(found.flatMap(({ card: c }) => (c.kind === "model" ? [c.id] : [])))];
  const last = new Map<string, T>();
  for (const f of found) {
    // Set again, so that it also moves to the end.
    last.delete(slot(f.card));
    last.set(slot(f.card), f);
  }
  return [...last.values()]
    .map((f): T => (f.card.kind === "model" && single.length > 1 ? { ...f, card: { kind: "compare", ids: single.slice(-4) } } : f))
    .slice(-MOST);
}
