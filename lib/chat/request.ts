/**
 * Building the request that goes on the wire.
 *
 * Extracted from `chat-client.tsx` for two reasons, and the second is the real
 * one. It is the prerequisite for carrying tool history across turns — and it is
 * the only way the context meter and the actual request cannot drift, because
 * they now call the same function. `measureHealth` used to re-derive its own
 * estimate from the message list, so it counted neither the search block nor a
 * single character of the in-turn tool transcript, and a build could report "ok"
 * while overflowing.
 *
 * Pure. No React, no fetch, no catalog lookups beyond what the caller passes in.
 */

import { attachmentsToPromptText } from "./attachments";
import { budgetActions, type ActionsBudget } from "./turn-actions";
import type { Attachment, ChatMessage, WebSource } from "./types";

export interface RouterMsg {
  role: "system" | "user" | "assistant" | "tool";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- multimodal parts
  content: any;
  /** Set on an assistant turn that requested tools, echoed so the model sees it. */
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  /** Set on a tool result, linking it to the call it answers. */
  tool_call_id?: string;
}

export interface RequestOptions {
  system: string;
  /** Whether the model can take image parts. */
  vision: boolean;
  /** Whether it can run Python, which has every file whole. */
  python?: boolean;
  searchSources?: WebSource[];
  /** The number each has in the turn. In their own order without it. */
  cite?: (source: WebSource) => number;
  /**
   * Append a one-line record of what each recent turn did.
   *
   * Off by default so the wire is unchanged until the flag is on.
   */
  actions?: ActionsBudget | false;
}

export function searchContextBlock(sources: WebSource[], cite?: (source: WebSource) => number): string {
  const body = sources
    .map((s, i) => `[${cite?.(s) ?? i + 1}] ${s.title} — ${s.url}\n${s.snippet}`)
    .join("\n\n");
  return (
    "Web search results for the user's latest message. Use them to answer with current " +
    "information and cite the ones you rely on inline as [1], [2], etc.\n\n" +
    body
  );
}

/**
 * How many earlier images ride along on a request, newest first.
 *
 * Only the last turn's images used to be re-sent, so "now compare it with the
 * screenshot I sent before" asked about an image the model could no longer
 * see. Six screenshots of base64 on every request is the opposite failure, so
 * earlier images are re-sent newest-first until either ceiling is reached.
 */
export const IMAGE_RESEND = { maxImages: 6, maxChars: 4_000_000 } as const;

/** The ids of the images this request carries. */
export function imagesToSend(
  msgs: ChatMessage[],
  budget: { maxImages: number; maxChars: number } = IMAGE_RESEND,
): Set<string> {
  const keep = new Set<string>();
  let chars = 0;
  let newestUser = true;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== "user") continue;
    const images = (m.attachments ?? []).filter((a) => a.kind === "image" && a.dataUrl);
    for (const im of images) {
      const size = im.dataUrl!.length;
      // The newest message's images always go, even over budget: they are
      // what the user is asking about right now.
      if (!newestUser && (keep.size >= budget.maxImages || chars + size > budget.maxChars)) continue;
      keep.add(im.id);
      chars += size;
    }
    newestUser = false;
  }
  return keep;
}

/**
 * The pictures of a message, by name. A picture that is not sent has to be
 * mentioned, or the model states that there never was one; and one that is
 * sent can only be opened, or put on a page, by whoever knows its name.
 */
function pictureNote(sent: Attachment[], withheld: Attachment[], vision: boolean): string {
  const names = (list: Attachment[]) => list.map((a) => a.name).join(", ");
  return [
    sent.length ? `[Attached: ${names(sent)}]` : "",
    withheld.length ? (vision ? `[Attached earlier and not shown again: ${names(withheld)}]` : `[Attached, but you cannot see pictures: ${names(withheld)}]`) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function toRouterMessages(msgs: ChatMessage[], opts: RequestOptions): RouterMsg[] {
  const out: RouterMsg[] = [{ role: "system", content: opts.system }];
  if (opts.searchSources?.length) {
    out.push({ role: "system", content: searchContextBlock(opts.searchSources, opts.cite) });
  }

  const actions =
    opts.actions === false || opts.actions === undefined
      ? new Map<string, string>()
      : budgetActions(
          msgs
            .filter((m) => m.role === "assistant" && m.toolCalls?.length)
            .map((m) => ({ id: m.id, calls: m.toolCalls ?? [] })),
          opts.actions,
        );

  const sendable = opts.vision ? imagesToSend(msgs) : new Set<string>();

  msgs.forEach((m) => {
    if (m.role === "assistant") {
      const line = actions.get(m.id);
      out.push({
        role: "assistant",
        content: line ? (m.content ? `${m.content}\n\n${line}` : line) : m.content,
      });
      return;
    }

    const textual = m.attachments ? attachmentsToPromptText(m.attachments, opts.python) : "";
    const images = (m.attachments ?? []).filter((a) => a.kind === "image" && a.dataUrl);
    const sent = images.filter((a) => sendable.has(a.id));
    const withheld = images.filter((a) => !sendable.has(a.id));
    const text = [m.content, textual, pictureNote(sent, withheld, opts.vision)].filter(Boolean).join("\n\n");
    out.push({
      role: "user",
      content: sent.length ? [{ type: "text", text }, ...sent.map((im) => ({ type: "image_url", image_url: { url: im.dataUrl } }))] : text,
    });
  });

  return out;
}

/** Characters a built request carries. What the meter should be counting. */
export function requestChars(msgs: RouterMsg[]): number {
  let n = 0;
  for (const m of msgs) {
    n += typeof m.content === "string" ? m.content.length : jsonChars(m.content);
    for (const c of m.tool_calls ?? []) n += c.function.name.length + c.function.arguments.length;
  }
  return n;
}

function jsonChars(v: unknown): number {
  if (v == null) return 0;
  try {
    return JSON.stringify(v).length;
  } catch {
    return 0;
  }
}
