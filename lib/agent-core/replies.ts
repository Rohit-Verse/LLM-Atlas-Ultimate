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
  /(?:^\s*|[.!?:\n]\s*|\b(?:now|next|first|then|so|sure|okay|ok|alright|great|good|perfect)[,.!]?\s+)(?:let me|let's|i['’]ll|i will|i am going to|i['’]m going to|i['’]m now going to|i need to|we need to|i should|we should)\s+(?!know\b|be (?:happy|glad|here|able)\b|wait\b|leave\b|stop\b|help you\b|assume\b|let you\b)[a-z]/i;

/** How it will go about things, as against a step it is about to take. */
const MANNER =
  /\b(?:i['’]ll|i will)\s+(?:also |always |be sure to |make sure to )?(?:use|keep|stick|remember|answer|reply|respond|avoid|follow|give|call|refer|address|stay|default|prefer|convert|write|speak)\b/i;
const STEP =
  /\b(?:now|next|first|then|update|create|add|fix|change|implement|modify|edit|run|check|read|open|look|search|build|start|begin|install|test|refactor|move|rename|delete|remove|replace|generate)\b/i;
const FROM_NOW_ON = /\b(?:from now on|going forward|from here on|in (?:the )?future|always|whenever|every time|in mind)\b/i;
const ACKNOWLEDGED = /^(?:saved|noted|got it|understood|remembered|done|all set|will do|okay|ok|sure|thanks|thank you)\b/i;
const ABOUT_REPLIES = /\b(?:answers?|repl(?:y|ies)|responses?|units?|tone|explanations?)\b/i;

/** "Saved. I'll use metric units and keep answers short." has nothing left to do. */
function promisesManner(end: string, paragraph: string): boolean {
  if (/[:…]$/.test(end)) return false;
  if (FROM_NOW_ON.test(end)) return true;
  return MANNER.test(end) && !STEP.test(end) && (ACKNOWLEDGED.test(paragraph) || ABOUT_REPLIES.test(end));
}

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
  if (FIRST_PERSON.test(end)) return !promisesManner(end, last);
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
    "You said what you would do next and then stopped, so it has not happened. Do it now: call the tool it needs, or write it out in your reply. If the task is already finished, say so and stop.",
};

/** Text that is a plan: steps, and enough of it to act on. */
export function looksLikePlan(text: string): boolean {
  const steps = text.match(/^\s*(?:\d+[.)]|[-*]\s+\*\*|#{2,4}\s)/gm)?.length ?? 0;
  return text.trim().length >= 240 && steps >= 3;
}

const lastSentence = (content: string): string =>
  content.trim().split(/\n\s*\n/).pop()!.trim().split(/(?<=[.!…:])\s+/).filter(Boolean).pop() ?? "";

/** "Here is your page." It hands something over, so it has to be there. */
export const handsOver = (text: string): boolean =>
  /\b(?:here(?:['’]s| is| are)|below is)\s+(?!how\b|why\b|what\b)[^.!?\n]{0,120}\b(?:page|site|website|file|app|card|component|document|report|deck|slides|script|stylesheet|game|dashboard|form|tool|version|code|html|svg)\b/i.test(text);

const FIRST_SOMETHING = /\b(?:first|before|check|verify|confirm|look|search|find|get|fetch|read|gather|collect|plan|checklist|to-?do|outline|quer(?:y|ies))\b/i;
const WILL_MAKE = /\b(?:i['’]ll|i will|let me|i can|i['’]m going to|time to|now)\b[^.!?]*\b(?:build|write|create|make|generate|produce|assemble|compose|code|design|put (?:it |this |that )?together)\b/i;
const MAKING = /\b(?:building|writing|creating|making|generating|producing|assembling|composing|coding|designing|putting (?:it |this |that )?together)\b/i;

/**
 * The reply says that the making starts now, or that the thing is there. "I'll
 * build you a page about the best models" is no such word: it says what the
 * work is, and what to look up for it may come first.
 */
export function startsWriting(content: string): boolean {
  const last = lastSentence(content);
  if (!last || last.length > 300 || FIRST_SOMETHING.test(last)) return false;
  if (handsOver(last)) return true;
  const ready = /\bnow\b/i.test(last) || /\bi (?:now )?have (?:all|everything|enough|what i need|the)\b/i.test(content);
  return ready && (WILL_MAKE.test(last) || MAKING.test(last));
}

const WHAT = String.raw`(?:page|site|website|app|application|game|tool|calculator|dashboard|component|file|files|code|project|version|document|report|sheet|spreadsheet|presentation|letter|invoice|plan|list|step|steps|pages|everything|it|they)`;
const FINISHED = new RegExp(
  String.raw`\b(?:all|both|the|your|this|every)\b(?:[ \w'’-]{0,40}?\b)?${WHAT}\b[^.!?\n]{0,60}?\b(?:is|are|['’]s|['’]re|has been|have been)\b (?:now |all |fully )?(?:complete|completed|done|ready|finished|in place|written|built|created|saved)\b|\b(?:everything|all) (?:is|['’]s) (?:now )?(?:done|ready|complete|in place)\b`,
  "i",
);
const LEFT_OVER = /\b(?:still (?:to do|open|missing|needs?|have to|need to)|remaining (?:steps?|files?|pages?|parts?)|not (?:yet )?(?:done|finished|complete|written|built)|next (?:step|up|i)|left to (?:do|write|build)|to be continued)\b/i;

/** A reply that says the work is over, and names nothing that is left. */
export const saysDone = (content: string): boolean => {
  const words = content.replace(/`{3}[\s\S]*?(?:`{3}|$)/g, "\n");
  return (FINISHED.test(words) || claimsChange(words)) && !LEFT_OVER.test(words);
};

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
