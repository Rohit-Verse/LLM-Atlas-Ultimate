/**
 * Whether a question can be answered straight away, without thinking first.
 *
 * Measured on 2026-12-29 with the free model that answers most questions: with
 * thinking the first word came after 2 seconds in the middle and 7 at worst,
 * without it after half a second. Sums and riddles came out right either way,
 * 35 of 35. What got worse was knowing when to look something up: asked for the
 * price of a model, it made one up. So whatever may need a tool is still thought
 * about, and so is long, hard or careful work.
 */
import { aboutModels } from "./agentic";
import { needsWeb } from "./needs-web";

/** Longer than this it is a piece of work, not a question. */
const MOST = 400;

const HARD =
  /```|\b(prove|proof|derive|step[ -]by[ -]step|debug|refactor|algorithm|function|regex|sql|code|script|program|analy[sz]e|analysis|trade-?offs?|strategy|plan|in (depth|detail)|detailed|thorough(ly)?|carefully|think|essay|report|calculat\w*|remember|remind|my (files?|documents?|notes?|project|repo\w*))\b/i;

/** `before` is what was said last: "and the cheapest?" is about models when the question before it was. */
export function isQuick(question: string, before: readonly string[] = []): boolean {
  const q = question.trim();
  return !!q && q.length <= MOST && !HARD.test(q) && !needsWeb(q) && !aboutModels(q, ...before);
}
