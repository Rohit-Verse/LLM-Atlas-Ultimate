import { writtenText } from "@/lib/chat/parts";
import type { ChatMessage } from "@/lib/chat/types";

const MOST = 12_000;
const MOST_ASKED = 2_000;
const MOST_ANSWERED = 1_200;
/** A command or a line of code is part of what was said. */
const SMALL_BLOCK = 400;

const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most).trimEnd()} (…)`);

/** What a message says, without the code: that comes along as files. */
function said(m: ChatMessage, limit: { asked: number; answered: number }): string {
  if (m.error) return "";
  const text = m.role === "user" ? m.content : m.content || writtenText(m);
  // A block that names a file is that file, and the files come along.
  const plain = m.role === "user" ? text : text.replace(/```([^\n]*)\n[\s\S]*?(```|$)/g, (block, info: string) => (block.length < SMALL_BLOCK && !/\.\w+/.test(info) ? block : "(code, in the files)"));
  const files = m.attachments?.filter((a) => !a.generated).map((a) => a.name) ?? [];
  return [clip(plain.trim(), m.role === "user" ? limit.asked : limit.answered), files.length ? `(Attached: ${files.join(", ")})` : "", m.plan ? `(The person said yes to this plan:\n${clip(m.plan.trim(), MOST_ANSWERED)})` : ""].filter(Boolean).join("\n");
}

/**
 * A conversation, short enough to begin a task with. What was asked first is
 * always in it, and then as much of the end as there is room for: the wish at
 * the start and the last word on it are what a task goes wrong without.
 */
export function digestOf(messages: readonly ChatMessage[], { most = MOST, asked = MOST_ASKED, answered = MOST_ANSWERED } = {}): string {
  const turns = messages.map((m) => ({ who: m.role === "user" ? "Person" : "Atlas", text: said(m, { asked, answered }) })).filter((t) => t.text);
  if (!turns.length) return "";
  const line = (t: (typeof turns)[number]) => `${t.who}: ${t.text}`;
  const first = line(turns[0]);
  const last: string[] = [];
  let room = most - first.length;
  let i = turns.length - 1;
  for (; i > 0; i--) {
    const next = line(turns[i]);
    if (next.length > room) break;
    room -= next.length;
    last.unshift(next);
  }
  return [first, ...(i > 0 ? [`(… ${i} ${i === 1 ? "message" : "messages"} left out here)`] : []), ...last].join("\n\n");
}
