/**
 * Shortening a conversation without losing what the agent needs from it.
 *
 * The old way cut every older message at a fixed length, the user's own request
 * included, so a long task ended with an agent that no longer knew what it had
 * been asked. Here the model writes a handover of the older part, and what must
 * not be left to a summary is added by the host word for word: the user's
 * messages, and whatever state the host keeps (the checklist, the files changed).
 *
 * Shared by Chat and Code, during a run and between runs. Pure: the model call
 * is injected.
 */

import type { LoopMessage } from "./loop";

export const COMPACT_SYSTEM = `You are writing a handover note. An agent is partway through a task and is about to lose its memory of the transcript below; your note is all it will have. Be specific and complete: names, paths, commands, values and exact error messages, never "some files" or "various fixes".

Use these headings, leaving out any that have nothing under them:
## Goal
What is being built or solved, and every requirement or preference stated so far.
## Done
What has been finished, naming each file or result and what changed in it.
## Learned
Facts needed later: where things are, how they fit together, commands that work, decisions and why.
## Problems
Errors met, their causes, and what fixed them. What was tried and did not work.
## Left to do
What remains, in order, starting with the very next step.

Write only the note.`;

const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.ceil(max * 0.6))}\n…\n${s.slice(-Math.floor(max * 0.4))}`);

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : "[attachment]"))
      .join("\n");
  }
  return "";
}

/** The transcript as text, each piece clipped harder until the whole fits. */
export function transcriptText(messages: readonly LoopMessage[], maxChars: number): string {
  const render = (scale: number) =>
    messages
      .map((m) => {
        if (m.role === "user") return `USER: ${clip(textOf(m.content), 6_000 * scale)}`;
        if (m.role === "tool") return `RESULT (${m.name ?? "tool"}): ${clip(textOf(m.content), 1_200 * scale)}`;
        if (m.role === "system") return `NOTE: ${clip(textOf(m.content), 1_200 * scale)}`;
        const calls = (m.tool_calls ?? []).map((c) => `CALL ${c.function.name} ${clip(c.function.arguments, 700 * scale)}`);
        const text = textOf(m.content).trim();
        return [text ? `AGENT: ${clip(text, 2_500 * scale)}` : "", ...calls].filter(Boolean).join("\n");
      })
      .filter(Boolean)
      .join("\n\n");
  for (const scale of [1, 0.6, 0.35, 0.2, 0.1]) {
    const text = render(scale);
    if (text.length <= maxChars) return text;
  }
  const text = render(0.1);
  // Both ends matter most: how it began, and where it has got to.
  return `${text.slice(0, Math.floor(maxChars * 0.3))}\n\n… (steps left out) …\n\n${text.slice(-Math.floor(maxChars * 0.7))}`;
}

const MAX_WORDS_EACH = 4_000;
const MAX_WORDS_TOTAL = 24_000;

/** The user's own messages, word for word. Over budget, the middle ones go: never the first or the latest. */
export function userWords(messages: readonly LoopMessage[]): string {
  const said = messages
    .filter((m) => m.role === "user")
    .map((m) => textOf(m.content).trim())
    // What Atlas itself put there in the user's place is not the user speaking.
    .filter((t) => t && !/^\[(Atlas|Summary|Checklist)/.test(t))
    .map((t) => clip(t, MAX_WORDS_EACH));
  let total = said.reduce((n, t) => n + t.length, 0);
  while (total > MAX_WORDS_TOTAL && said.length > 2) total -= said.splice(1, 1)[0].length;
  return said.map((t, i) => `${i + 1}. ${t}`).join("\n\n");
}

export interface CompactDeps {
  /** One plain model call: system prompt and user message in, text out. */
  ask: (system: string, user: string) => Promise<string>;
  /** Room for the transcript in that call, in characters. */
  maxChars: number;
  /** State the host keeps, added word for word. */
  facts?: () => string;
}

/** A note that replaces `messages`, or null when the model did not write a usable one. */
export async function summarise(messages: readonly LoopMessage[], deps: CompactDeps): Promise<string | null> {
  const words = userWords(messages);
  const text = transcriptText(messages, deps.maxChars);
  let note = "";
  try {
    note = (await deps.ask(COMPACT_SYSTEM, `The transcript:\n\n${text}\n\nWrite the handover note now.`)).trim();
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
  }
  if (note.length < 80) return null;
  const facts = deps.facts?.().trim();
  return [
    "[Summary of the earlier steps]",
    note,
    words ? `## The user's messages so far, word for word\n${words}` : "",
    facts ? `## State right now\n${facts}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Characters a request may reach before its older steps are summarised: the
 * model's window, less room to answer and a margin, since how many characters
 * make a token varies with the text.
 */
export function roomFor(model: { contextWindow?: number; maxOutput?: number } | undefined): number {
  const window = model?.contextWindow || 128_000;
  return Math.max(24_000, Math.floor((window - Math.min(model?.maxOutput || 16_000, window * 0.25)) * 3.2 * 0.85));
}

/** Where the last `keep` user turns begin. */
function lastTurns(history: readonly LoopMessage[], keep: number): number {
  let seen = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user" && ++seen === keep) return i;
  }
  return 0;
}

/**
 * A finished conversation with its older turns replaced by a summary. The most
 * recent `keepTurns` user turns stay as they are. Null when there is nothing
 * worth replacing, or the summary could not be written.
 */
export async function compactConversation(
  history: readonly LoopMessage[],
  deps: CompactDeps,
  keepTurns = 1,
): Promise<LoopMessage[] | null> {
  const cut = lastTurns(history, keepTurns);
  if (cut < 2) return null;
  const note = await summarise(history.slice(0, cut), deps);
  if (!note) return null;
  return [
    { role: "user", content: `${note}\n\nThis replaces the earlier part of our conversation. Carry on from here.` },
    { role: "assistant", content: "Understood. I have the summary and will carry on from there." },
    ...history.slice(cut),
  ];
}
