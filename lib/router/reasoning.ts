import type { ProviderId } from "@/lib/catalog/types";
import type { ChatMessage } from "./index";

// A model's own thinking, on the way in and on the way back out.

/**
 * How each provider takes earlier reasoning back.
 *
 * Between the tool calls of one task the model is still in the middle of a
 * thought. Without it, DeepSeek refuses the next request outright, and models
 * that plan in it (Kimi, GLM, MiniMax, Nemotron) start over every round.
 * Providers missing here have no field for it, and some reject one they do not
 * know, so nothing is sent.
 */
const REPLAY: Partial<Record<ProviderId, "content" | "openrouter">> = {
  deepseek: "content",
  zai: "content",
  nvidia: "content",
  local: "content",
  openrouter: "openrouter",
};

/** Refuses a request in which any assistant message lacks the field. */
const REQUIRED = new Set<ProviderId>(["deepseek"]);

/** Messages as this provider wants them, with reasoning in the field it reads or not at all. */
export function replayReasoning(
  messages: readonly ChatMessage[],
  provider: ProviderId,
  choice?: "send" | "omit",
): ChatMessage[] {
  const how = choice === "omit" ? undefined : (REPLAY[provider] ?? (choice === "send" ? "content" : undefined));
  const required = how === "content" && (choice === "send" || REQUIRED.has(provider));
  return messages.map((m) => {
    if (m.role !== "assistant") return m;
    const { reasoning_content: text, reasoning_details: details, ...rest } = m;
    const bare: ChatMessage & { reasoning?: string } = rest;
    // Google signs each call and wants the signature back; nobody else knows the field.
    if (provider !== "google" && bare.tool_calls?.some((c) => c.extra_content !== undefined)) {
      bare.tool_calls = bare.tool_calls.map(({ extra_content: _signature, ...c }) => c);
    }
    if (how === "openrouter") {
      // What came straight from Claude is written differently, and is not read here.
      const own = details?.filter((d) => !/thinking$/.test(String((d as { type?: unknown } | null)?.type)));
      if (own?.length) return { ...bare, reasoning_details: own };
      return text ? { ...bare, reasoning: text } : bare;
    }
    // A space rather than nothing: an empty value counts as missing.
    if (how === "content" && (text || required)) return { ...bare, reasoning_content: text || " " };
    return bare;
  });
}

/**
 * Join streamed `reasoning_details` fragments into the blocks they came from.
 *
 * Each fragment names its block by `index`. Text is appended; a signature or an
 * id arrives once and is kept. They have to go back exactly as they were, so
 * nothing else is touched.
 */
export function mergeReasoningDetails(
  into: Record<string, unknown>[],
  fragments: readonly unknown[],
): Record<string, unknown>[] {
  for (const f of fragments) {
    if (!f || typeof f !== "object") continue;
    const next = f as Record<string, unknown>;
    const block =
      next.index === undefined ? undefined : into.find((b) => b.index === next.index && b.type === next.type);
    if (!block) {
      into.push({ ...next });
      continue;
    }
    for (const [k, v] of Object.entries(next)) {
      if (v == null) continue;
      const appended = (k === "text" || k === "summary" || k === "data") && typeof v === "string";
      block[k] = appended ? `${typeof block[k] === "string" ? block[k] : ""}${v}` : v;
    }
  }
  return into;
}

// ── Thinking written into the answer ────────────────────────────────────────

const THINK_TAGS: readonly (readonly [string, string])[] = [
  ["<think>", "</think>"],
  ["<thinking>", "</thinking>"],
  ["[THINK]", "[/THINK]"],
  ["◁think▷", "◁/think▷"],
];

/** How much of the end of `s` could be the start of `tag`. */
function partial(s: string, tag: string): number {
  for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (s.endsWith(tag.slice(0, n))) return n;
  return 0;
}

/**
 * Separate thinking that a host left inside the answer.
 *
 * Only a block at the start counts. One in the middle of a reply is more likely
 * to be an answer that mentions the tag.
 */
export function createThinkSplitter() {
  let closer: string | null = null;
  let settled = false;
  let afterBlock = false;
  let buf = "";

  const step = (final: boolean): { text: string; reasoning: string } => {
    let reasoning = "";
    while (!settled) {
      if (closer) {
        const end = buf.indexOf(closer);
        if (end < 0) {
          const keep = final ? 0 : partial(buf, closer);
          reasoning += buf.slice(0, buf.length - keep);
          buf = buf.slice(buf.length - keep);
          return { text: "", reasoning };
        }
        reasoning += buf.slice(0, end);
        buf = buf.slice(end + closer.length);
        closer = null;
        afterBlock = true;
        continue;
      }
      const lead = buf.trimStart();
      const hit = THINK_TAGS.find(([open]) => lead.startsWith(open));
      if (hit) {
        closer = hit[1];
        buf = lead.slice(hit[0].length);
        continue;
      }
      if (!final && THINK_TAGS.some(([open]) => open.startsWith(lead))) return { text: "", reasoning };
      settled = true;
      if (afterBlock) buf = lead;
    }
    const text = buf;
    buf = "";
    return { text, reasoning };
  };

  return {
    push(chunk: string) {
      buf += chunk;
      return step(false);
    },
    flush: () => step(true),
  };
}
