/**
 * Search every conversation's text, not just its title.
 *
 * The history rail filtered on titles, so a conversation was findable only by
 * the first line of its first message. This matches the words of a query
 * against every message, ranks the conversations that contain all of them, and
 * returns a snippet around the first match so the user can see why it matched.
 *
 * Pure and synchronous over what it is given; `searchChats` below feeds it
 * messages from storage, cached by each conversation's last update.
 */
import type { ChatMessage, Conversation } from "@/lib/chat/types";

export interface ChatSearchHit {
  conversationId: string;
  title: string;
  /** Text around the first match, with the match intact. Empty for a title-only hit. */
  snippet: string;
  /** The message the snippet came from. */
  messageId?: string;
  updatedAt: number;
  score: number;
}

/** Lower-cased words of two or more characters, deduplicated. */
export function queryTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}_.#+-]+/u)
        .map((t) => t.replace(/^[.\-]+|[.\-]+$/g, ""))
        .filter((t) => t.length >= 2),
    ),
  ];
}

/**
 * A message as it reads, not as it was written: markdown syntax would both
 * show up in snippets and split words ("**fast**") away from a query.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/^\s{0,3}(`{3,}|~{3,}).*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\|/g, " ")
    .replace(/^\s*:?-{3,}:?\s*$/gm, "");
}

/** About `radius` characters either side of `at`, cut at word boundaries. */
export function snippetAround(text: string, at: number, length: number, radius = 60): string {
  const flat = text.replace(/\s+/g, " ");
  // Positions shift when whitespace collapses; re-find the match in the flat text.
  const needle = text.slice(at, at + length).replace(/\s+/g, " ").toLowerCase();
  const pos = Math.max(0, flat.toLowerCase().indexOf(needle));
  let start = Math.max(0, pos - radius);
  let end = Math.min(flat.length, pos + needle.length + radius);
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space !== -1 && space < pos) start = space + 1;
  }
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > pos + needle.length) end = space;
  }
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`;
}

export function rankConversations(
  query: string,
  conversations: Conversation[],
  messagesOf: (conversationId: string) => ChatMessage[] | undefined,
  limit = 30,
): ChatSearchHit[] {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const hits: ChatSearchHit[] = [];

  for (const c of conversations) {
    if (c.temporary) continue;
    const title = c.title.toLowerCase();
    const messages = (messagesOf(c.id) ?? []).filter((m) => m.content && !m.error);
    const plain = messages.map((m) => plainText(m.content));
    const lowered = plain.map((m) => m.toLowerCase());
    // Every term has to appear somewhere in the conversation.
    const everywhere = terms.every((t) => title.includes(t) || lowered.some((m) => m.includes(t)));
    if (!everywhere) continue;

    // The words together, in order, count for more than the words apart.
    const phrase = terms.length > 1 ? terms.join(" ") : "";
    let score = phrase ? lowered.filter((m) => m.includes(phrase)).length * 4 : 0;
    for (const t of terms) {
      if (title.includes(t)) score += 5;
      for (const m of lowered) {
        let from = 0;
        let n = 0;
        while (n < 5 && (from = m.indexOf(t, from)) !== -1) {
          n++;
          from += t.length;
        }
        score += n;
      }
    }

    // The snippet comes from the message that holds the most terms, at the
    // first of them.
    let best = -1;
    let bestCount = 0;
    lowered.forEach((m, i) => {
      const count = terms.filter((t) => m.includes(t)).length + (phrase && m.includes(phrase) ? 1 : 0);
      if (count > bestCount) {
        best = i;
        bestCount = count;
      }
    });
    let snippet = "";
    let messageId: string | undefined;
    if (best >= 0) {
      const m = lowered[best];
      // Anchored on the phrase when it is there, else on the earliest word.
      const first =
        phrase && m.includes(phrase)
          ? { t: phrase, at: m.indexOf(phrase) }
          : terms
              .map((t) => ({ t, at: m.indexOf(t) }))
              .filter((x) => x.at >= 0)
              .sort((a, b) => a.at - b.at)[0];
      snippet = snippetAround(plain[best], first.at, first.t.length);
      messageId = messages[best].id;
    }
    hits.push({ conversationId: c.id, title: c.title, snippet, messageId, updatedAt: c.updatedAt, score });
  }

  return hits.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt).slice(0, limit);
}

/** Messages by conversation, re-read only when the conversation has changed. */
const cache = new Map<string, { updatedAt: number; messages: ChatMessage[] }>();

export async function searchChats(
  query: string,
  conversations: Conversation[],
  load: (conversationId: string) => Promise<ChatMessage[]>,
): Promise<ChatSearchHit[]> {
  if (!queryTerms(query).length) return [];
  await Promise.all(
    conversations
      .filter((c) => !c.temporary && cache.get(c.id)?.updatedAt !== c.updatedAt)
      .map(async (c) => {
        try {
          cache.set(c.id, { updatedAt: c.updatedAt, messages: await load(c.id) });
        } catch {
          /* one unreadable conversation must not empty the results */
        }
      }),
  );
  return rankConversations(query, conversations, (id) => cache.get(id)?.messages);
}
