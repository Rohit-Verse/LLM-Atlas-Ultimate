import { CUT_OFF } from "@/lib/agent-core/pick-up";
import type { MessagePart } from "@/lib/agent-core/types";
import type { ChatMessage } from "./types";

/**
 * A message as the ordered things it was made of.
 *
 * `ChatMessage.parts` is additive. `content` remains the answer — it is what
 * search indexes, what export writes, what the artifact scanner reads and what
 * the remote store keeps — and `parts` records how the turn got there. Messages
 * written before parts existed, and ones read back from a store that does not
 * keep them, are given an equivalent list here, so a renderer only ever has to
 * know one shape.
 *
 * Pure.
 */

/** The parts of a message: the stored ones, or the closest reconstruction. */
export function partsOf(m: Pick<ChatMessage, "content" | "reasoning" | "toolCalls" | "parts">): MessagePart[] {
  if (m.parts?.length) return m.parts;
  const out: MessagePart[] = [];
  if (m.reasoning) out.push({ type: "thinking", text: m.reasoning });
  for (const t of m.toolCalls ?? []) {
    out.push({
      type: "tool",
      id: t.id,
      name: t.name,
      arguments: t.arguments ?? "",
      // The flat record never kept whether a call failed, so a finished one is
      // "done" and one with no result yet is still running.
      status: t.result === undefined ? "running" : "done",
      ...(t.result !== undefined ? { result: t.result } : {}),
    });
  }
  if (m.content) out.push({ type: "text", text: m.content });
  return out;
}

/**
 * Everything that led up to the answer: thinking, tool calls, and the text the
 * model wrote between them.
 *
 * The final text part is left out because it is the answer, and the answer is
 * rendered from `content` — which a retry, a repair or a prose fallback may
 * have rewritten after the loop finished. While `content` is empty there is no
 * answer yet, and what was said last is part of the work. Images are left out
 * too; they are attachments of the message, shown at size.
 */
export function processParts(parts: readonly MessagePart[], content?: string): MessagePart[] {
  let lastText = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].type === "text") {
      lastText = i;
      break;
    }
  }
  // Text that is followed by a tool call is preamble, not the answer.
  const trailingTool = parts.findLastIndex((p) => p.type === "tool");
  const answerAt = lastText > trailingTool && content?.trim() !== "" ? lastText : -1;
  return parts.filter((p, i) => i !== answerAt && p.type !== "image");
}

type Written = Pick<ChatMessage, "content" | "reasoning" | "toolCalls" | "parts">;

/**
 * The answer itself.
 *
 * While a tool runs, and for good when the reply was stopped there, `content`
 * still holds what was said before the call. That stands with the work already,
 * so it is not the answer as well.
 */
export function answerText(m: Written): string {
  const last = (m.parts ?? []).findLast((p) => p.type === "text" || p.type === "tool");
  if (last?.type !== "tool") return m.content;
  const said = (m.parts ?? []).findLast((p) => p.type === "text")?.text.trim();
  const text = m.content.trimEnd();
  return said && text.endsWith(said) ? text.slice(0, -said.length) : m.content;
}

/**
 * Everything a reply wrote, in order: what it said between its work, then the
 * answer. A page can be in either, because a model may write it and only then
 * reach for a tool.
 */
export function writtenText(m: Written): string {
  const before = processParts(partsOf(m), m.content).flatMap((p) => (p.type === "text" ? [p.text] : []));
  return [...before, answerText(m)].filter((t) => t.trim()).join("\n\n");
}

/**
 * A copy safe to put in the store.
 *
 * The loop mutates its parts in place as the turn proceeds; handing the store
 * those same objects would change a rendered message underneath React.
 */
export function snapshotParts(parts: readonly MessagePart[]): MessagePart[] {
  return parts.map((p) => ({ ...p }));
}

/**
 * Close out parts that were cut short.
 *
 * A turn that ended by abort, error or a closed tab leaves tool parts saying
 * "running" forever, and a spinner on a message from yesterday is a lie.
 */
export function settleParts(parts: readonly MessagePart[]): MessagePart[] {
  return parts
    .filter((p) => !(p.type === "tool" && p.status === "writing"))
    .map((p) => (p.type === "tool" && p.status === "running" ? { ...p, status: "error" as const, result: p.result ?? CUT_OFF } : { ...p }));
}
