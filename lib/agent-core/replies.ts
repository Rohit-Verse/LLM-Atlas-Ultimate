/**
 * What a reply without a tool call amounts to.
 *
 * A model ends its turn by replying without calling a tool, so everything that
 * looks like that ends the turn, including replies that were never meant to:
 * nothing at all, reasoning with no answer, or "I'll now update the file:" with
 * no call after it. Each used to be reported as a finished task. They are told
 * apart here, and answered with a nudge that says what is missing.
 *
 * Pure.
 */

export type ReplyKind =
  /** A real answer. The turn is over. */
  | "answer"
  /** No text and no reasoning. */
  | "empty"
  /** The model thought and then said nothing. */
  | "reasoning_only"
  /** It said what it would do next and then did not do it. */
  | "announced";

const FIRST_PERSON =
  /(?:^\s*|[.!?:\n]\s*|\b(?:now|next|first|then|so|okay|ok|alright|great|good|perfect)[,.!]?\s+)(?:let me|let's|i['’]ll|i will|i am going to|i['’]m going to|i['’]m now going to|i need to|we need to|i should|we should)\s+(?!know\b|be (?:happy|glad|here|able)\b|wait\b|leave\b|stop\b|help you\b|assume\b|let you\b)[a-z]/i;

const SIGN_OFF = /\b(let me know|feel free|happy to help|if you(?:['’]d| would) like|would you like|do you want|shall i|should i)\b/i;

/**
 * Whether the end of a reply promises an action rather than reporting one.
 *
 * Only the last paragraph is read. A reply that opened with "I'll start by…" and
 * went on to finish the work is an answer.
 */
export function announcesAction(content: string): boolean {
  const text = content.trim();
  if (!text || text.endsWith("```")) return false;
  const last = text.split(/\n\s*\n/).pop()!.trim();
  if (last.length > 600 || last.endsWith("?") || SIGN_OFF.test(last)) return false;
  // The final sentence decides: "I will add tests. Done, all pass." is done.
  const sentences = last.split(/(?<=[.!…:])\s+/).filter(Boolean);
  const end = sentences[sentences.length - 1] ?? last;
  if (FIRST_PERSON.test(end)) return true;
  // "Now updating the component:" — a heading for a call that never came.
  return /:$/.test(end) && /\b(now|next|first|let me|i['’]ll|updating|creating|adding|running|writing|fixing|checking)\b/i.test(end);
}

export function classifyReply(r: { content: string; reasoning: string; images?: number }): ReplyKind {
  if (!r.content.trim()) {
    if (r.images) return "answer";
    return r.reasoning.trim() ? "reasoning_only" : "empty";
  }
  return announcesAction(r.content) ? "announced" : "answer";
}

export const NUDGE: Record<Exclude<ReplyKind, "answer">, string> = {
  empty:
    "Your last reply was empty. Carry on with the task: call a tool, or, if everything is done, say what you did.",
  reasoning_only:
    "Your last reply had no visible text and no tool call, so nothing happened. Carry on with the task: call a tool, or give your answer.",
  announced:
    "You said what you would do next but did not call a tool, so it has not happened. Do it now. If the task is already finished, say so and stop.",
};

/** Text that is a plan: steps, and enough of it to act on. */
export function looksLikePlan(text: string): boolean {
  const steps = text.match(/^\s*(?:\d+[.)]|[-*]\s+\*\*|#{2,4}\s)/gm)?.length ?? 0;
  return text.trim().length >= 240 && steps >= 3;
}

/** A reply that says files were changed. Checked against whether any were. */
export function claimsChange(content: string): boolean {
  const text = content.slice(0, 4_000);
  if (/\b(?:no changes? (?:was|were|is|are)? ?(?:needed|necessary|made|required)|nothing (?:to change|was changed)|did(?:n['’]t| not) (?:change|modify|edit))\b/i.test(text)) {
    return false;
  }
  return /\b(?:i(?:['’]ve| have)?|we(?:['’]ve| have)?)\s+(?:also |now |just |successfully )?(?:updated|created|added|fixed|changed|implemented|modified|edited|rewrote|rewritten|refactored|removed|replaced|written|wrote|built)\b/i.test(
    text,
  );
}
