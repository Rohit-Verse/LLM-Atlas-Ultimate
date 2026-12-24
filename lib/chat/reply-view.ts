/**
 * A reply as it reads on screen: the work and the text in the order they
 * happened, each live card under the work that filled it, then the answer.
 *
 * Pure.
 */
import { blocksOf, type Block } from "@/lib/conversation/steps";
import { withoutFiles } from "./artifact-extract";
import { asCard, pickCards, type AnswerCard } from "./blocks";
import { madeFiles } from "./made-files";
import { answerText, partsOf, processParts, settleParts } from "./parts";
import type { ChatMessage } from "./types";

export type ReplyBlock = Block | { kind: "cards"; id: string; cards: AnswerCard[] };

export interface ReplyView {
  /** What led up to the answer. */
  blocks: ReplyBlock[];
  /** The answer, with the files it holds taken out: those are shown as themselves. */
  answer: string;
  /** The answer has started, be it words or a file: the work before it is done. */
  begun: boolean;
  /** The files it made or changed. */
  made: string[];
  cards: AnswerCard[];
  /** Why there is no answer. */
  failure?: string;
}

/** What was asked and what came back, which are read as one. */
export interface Exchange {
  id: string;
  user?: ChatMessage;
  reply?: ChatMessage;
}

/** A reply with no question before it, such as a second opinion, stands alone. */
export function exchangesOf(messages: readonly ChatMessage[]): Exchange[] {
  const out: Exchange[] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (m.role === "user") out.push({ id: m.id, user: m });
    else if (last?.user && !last.reply) last.reply = m;
    else out.push({ id: m.id, reply: m });
  }
  return out;
}

/**
 * `output` is what running tools have printed so far, by call id. A reply nobody
 * is writing any more has none: what a closed tab left running was cut off.
 */
export function replyView(m: ChatMessage, output?: Record<string, string>, live = true): ReplyView {
  const parts = live ? partsOf(m) : settleParts(partsOf(m));
  // An error takes the answer's place, so what was being said stays with the work.
  const lead = blocksOf(m.error ? parts.filter((p) => p.type !== "image") : processParts(parts, m.content), output);

  const cards = pickCards(
    parts.flatMap((p) => {
      const card = p.type === "tool" ? asCard(p.card) : null;
      return card && p.type === "tool" ? [{ card, from: p.id }] : [];
    }),
  );
  const blocks: ReplyBlock[] = [];
  for (const b of lead) {
    if (b.kind === "text") {
      // The same sentence as the error under it.
      if (m.error && b.text.trim() === m.content.trim()) continue;
      const text = withoutFiles(b.text, m.excerpts);
      if (text.trim()) blocks.push({ ...b, text });
      continue;
    }
    blocks.push(b);
    const here = cards.filter((c) => b.steps.some((s) => s.kind === "tool" && s.id === c.from));
    if (here.length) blocks.push({ kind: "cards", id: `cards:${b.id}`, cards: here.map((c) => c.card) });
  }

  const answer = m.error ? "" : answerText(m);
  return {
    blocks,
    answer: withoutFiles(answer, m.excerpts),
    begun: !!answer.trim(),
    made: madeFiles(m),
    cards: cards.map((c) => c.card),
    ...(m.error ? { failure: m.content } : {}),
  };
}
