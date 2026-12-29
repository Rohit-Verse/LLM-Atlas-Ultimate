/**
 * A conversation's title, written by a model after the first exchange.
 *
 * Until then it is the beginning of the first message, which names most
 * conversations "Can you help me with…". One short completion does better, on
 * the side, as soon as the answer shows what it is about.
 */
import type { WireEvent } from "@/lib/agent-core/loop";
import { THINKING } from "@/lib/agent-core/thinking";

const MAX_TITLE = 60;

/** The request. The answer is clipped: the gist is in its first paragraph. */
export function titleMessages(user: string, answer: string) {
  return [
    {
      role: "system" as const,
      content:
        "You name conversations. Reply with a title of 2 to 6 words that says what the " +
        "conversation is about. No quotes, no punctuation at the end, no preamble. " +
        "Write it in the language of the first message.",
    },
    {
      role: "user" as const,
      content:
        `First message:\n${user.slice(0, 1_500)}\n\n` +
        (answer.trim() ? `Reply (start):\n${answer.trim().slice(0, 800)}\n\n` : "") +
        "Title:",
    },
  ];
}

/**
 * The title out of whatever the model wrote, or null when nothing usable is
 * there. Models wrap titles in quotes, prefix them with "Title:", bold them, or
 * explain themselves on the next line; all of that is removed.
 */
export function cleanTitle(raw: string): string | null {
  const line = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  let t = line
    .replace(/^(title|conversation title)\s*[:\-–]\s*/i, "")
    .replace(/^[#>*_\s]+|[*_\s]+$/g, "")
    .replace(/^["'“‘`]+|["'”’`]+$/g, "")
    .replace(/[.!?:;,]+$/, "")
    .trim();
  if (!t) return null;
  const words = t.split(/\s+/);
  if (words.length > 10) return null;
  if (t.length > MAX_TITLE) t = `${t.slice(0, MAX_TITLE - 1).trimEnd()}…`;
  return t;
}

/** Ask for a title. Never throws: a title is a nicety, and the old one stays. */
export async function generateTitle(
  post: (body: Record<string, unknown>) => AsyncIterable<WireEvent>,
  modelId: string,
  user: string,
  answer: string,
): Promise<string | null> {
  if (!user.trim()) return null;
  let text = "";
  try {
    for await (const ev of post({
      modelId,
      messages: titleMessages(user, answer),
      // Room for a model that thinks whatever it is told: one that was cut off
      // while thinking leaves no title at all. The title is a dozen tokens.
      thinkingTokens: THINKING.none,
      maxTokens: 1_500,
      aside: true,
    })) {
      if (ev.type === "delta") text += ev.text;
      else if (ev.type === "error") return null;
    }
  } catch {
    return null;
  }
  return cleanTitle(text);
}
