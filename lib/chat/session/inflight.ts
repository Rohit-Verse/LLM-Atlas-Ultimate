/**
 * Replies that are still being written, by conversation.
 *
 * A running turn saves its reply every two seconds, so the copy on disk can be
 * up to two seconds behind. When the user opens a conversation whose turn is
 * still running, the store loads from disk and then overlays these, so the
 * reply appears as it is now rather than as it was at the last save.
 *
 * Deliberately dependency-free: the chat store imports it.
 */
import type { ChatMessage } from "@/lib/chat/types";

const live = new Map<string, { conversationId: string; node: ChatMessage }>();

export function setInflight(conversationId: string, node: ChatMessage): void {
  live.set(node.id, { conversationId, node });
}

export function clearInflight(messageId: string): void {
  live.delete(messageId);
}

export function inflightFor(conversationId: string): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const v of live.values()) if (v.conversationId === conversationId) out.push(v.node);
  return out;
}

/** Replace stored rows with their live copies, and add any not yet saved. */
export function overlayInflight(conversationId: string, rows: ChatMessage[]): ChatMessage[] {
  const nodes = inflightFor(conversationId);
  if (!nodes.length) return rows;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const merged = rows.map((r) => byId.get(r.id) ?? r);
  const seen = new Set(rows.map((r) => r.id));
  for (const n of nodes) if (!seen.has(n.id)) merged.push(n);
  return merged;
}
