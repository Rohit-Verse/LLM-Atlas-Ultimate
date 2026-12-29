/**
 * Facts worth remembering, proposed by a model and kept only if the user says so.
 *
 * Memory used to be captured by a regex over "remember that …", which catches
 * the one phrasing nobody uses in passing and misses "I'm on a Mac", "we deploy
 * to Fly" and "keep answers short" — the facts that would actually make the
 * next conversation better. A model is good at noticing those. It is not
 * trusted to keep them: every fact is shown under the reply with Save and
 * Dismiss, and nothing is written until the user picks Save.
 *
 * Cheap by construction: a prefilter skips messages with no first-person
 * signal at all, so a question about TCP never pays for an extra request.
 */
import type { WireEvent } from "@/lib/agent-core/loop";
import { THINKING } from "@/lib/agent-core/thinking";

export const MAX_PROPOSALS = 3;
const MAX_FACT = 140;

/**
 * Whether the user's message could say anything about them worth keeping.
 * Deliberately generous: a false positive costs one small request, a false
 * negative costs a fact.
 */
export function mightHoldMemory(userText: string): boolean {
  const t = userText.trim();
  if (t.length < 12) return false;
  return /\b(i|i'm|im|i've|i'd|i'll|my|me|mine|we|we're|our|us|call me|prefer|always|never|usually)\b/i.test(t);
}

export function proposalMessages(user: string, answer: string, existing: string[]) {
  return [
    {
      role: "system" as const,
      content:
        "You decide what is worth remembering about a user for future conversations. " +
        "From the user's message, list at most 3 durable facts about the USER: stable preferences " +
        "(tone, format, tools, languages), their role or expertise, their setup, or ongoing projects. " +
        "Skip anything only about this one task, anything already known, guesses, and anything " +
        "sensitive (credentials, health, finances, exact addresses, other people's details). " +
        "Write each fact as a short third-person sentence, e.g. \"Prefers TypeScript over JavaScript\". " +
        'Reply with ONLY a JSON array of strings, and [] when nothing qualifies — which is most of the time.',
    },
    {
      role: "user" as const,
      content:
        (existing.length ? `Already remembered:\n${existing.slice(0, 30).map((e) => `- ${e}`).join("\n")}\n\n` : "") +
        `User's message:\n${user.slice(0, 2_000)}\n\n` +
        `Assistant's reply (start, for context only):\n${answer.slice(0, 600)}\n\nJSON:`,
    },
  ];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

/**
 * The proposals out of whatever the model wrote. Tolerates a code fence, a
 * reasoning block, or prose around the array; drops anything too long, empty,
 * duplicated, or already remembered (by containment either way).
 */
export function parseProposals(raw: string, existing: string[]): string[] {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const known = existing.map(norm).filter(Boolean);
  const out: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const fact = item.replace(/\s+/g, " ").trim().replace(/^[-•*]\s*/, "");
    if (fact.length < 6 || fact.length > MAX_FACT) continue;
    const n = norm(fact);
    if (!n) continue;
    if (known.some((k) => k.includes(n) || n.includes(k))) continue;
    if (out.some((o) => norm(o) === n)) continue;
    out.push(fact);
    if (out.length === MAX_PROPOSALS) break;
  }
  return out;
}

/** Ask for proposals. Never throws: memory is a nicety, and none is the default. */
export async function proposeMemories(
  post: (body: Record<string, unknown>) => AsyncIterable<WireEvent>,
  modelId: string,
  user: string,
  answer: string,
  existing: string[],
): Promise<string[]> {
  if (!mightHoldMemory(user)) return [];
  let text = "";
  try {
    for await (const ev of post({
      modelId,
      messages: proposalMessages(user, answer, existing),
      thinkingTokens: THINKING.aside,
      maxTokens: 1_500,
      aside: true,
    })) {
      if (ev.type === "delta") text += ev.text;
      else if (ev.type === "error") return [];
    }
  } catch {
    return [];
  }
  return parseProposals(text, existing);
}
