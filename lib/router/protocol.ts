import type { ModelRoute } from "@/lib/catalog/types";
import type { ChatContentPart, ChatMessage, StreamParams } from "./index";
import { NO_QUIRKS, type RouteQuirks } from "./adapt";

// Wire-protocol translation, so the router's streaming loop only has to know one
// shape.
//
// Every provider Atlas dials speaks OpenAI-compatible `/chat/completions` except
// Anthropic, whose Messages API differs in endpoint, auth header, body shape and
// SSE frame names. The obvious way to support it — branch inside
// `streamChatEvents` — would put a second control flow through the work queue,
// the timeout tiers, tool accumulation and the BARREN check, which is where all
// the hard-won behaviour lives.
//
// So this module translates at the two edges instead:
//
//   * `endpointFor` / `buildAnthropicBody` shape the request on the way out.
//   * `normalizeFrame` rewrites each inbound SSE frame into the OpenAI chunk
//     shape on the way in.
//
// The parsing loop is then completely unaware there is more than one protocol,
// and for OpenAI `normalizeFrame` is the identity — so the path that carries
// every existing model is byte-for-byte what it was.

export type WireProtocol = "openai" | "anthropic";

/** Anthropic pins its API shape to a dated version. */
const ANTHROPIC_VERSION = "2023-06-01";

/** The auth and versioning headers a protocol requires. */
export function protocolHeaders(
  protocol: WireProtocol,
  apiKey: string | undefined,
): Record<string, string> {
  if (protocol === "anthropic") {
    // Anthropic does not use `Authorization: Bearer`.
    return apiKey
      ? { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION }
      : { "anthropic-version": ANTHROPIC_VERSION };
  }
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

/**
 * The streaming chat endpoint for a protocol.
 *
 * Anthropic's base URL is written both ways in the wild — `https://api.anthropic.com`
 * and `https://api.anthropic.com/v1` — so the version segment is normalised
 * rather than assumed. This is not hypothetical: **`ANTHROPIC_BASE_URL` is
 * already a well-known variable** (the Anthropic SDK and Claude Code both read
 * it, usually set to the bare root). Atlas resolves base URLs as
 * `process.env[`${ID}_BASE_URL`]`, so an unrelated tool's setting silently
 * becomes Atlas's, and appending `/messages` to the root yields a 404. Accepting
 * both spellings makes that collision harmless instead of mystifying.
 */
export function endpointFor(protocol: WireProtocol, baseUrl: string): string {
  if (protocol !== "anthropic") return `${baseUrl}/chat/completions`;
  const root = baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  return `${root}/v1/messages`;
}

/**
 * The model-listing endpoint, normalised the same way as `endpointFor`.
 *
 * The catalog sync discovers routes from these listings, so it inherits the
 * `ANTHROPIC_BASE_URL` hazard described above verbatim.
 */
export function modelsEndpointFor(protocol: WireProtocol, baseUrl: string): string {
  if (protocol !== "anthropic") return `${baseUrl}/models`;
  const root = baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  return `${root}/v1/models`;
}

// ── Request: OpenAI-shaped params → Anthropic Messages body ─────────────────

type AnthropicPart =
  | { type: "text"; text: string }
  | { type: "image"; source: Record<string, unknown> }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string }
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string };

/** `data:image/png;base64,AAA…` → Anthropic's base64 source block. */
function imageSource(url: string): Record<string, unknown> {
  const m = /^data:([^;]+);base64,(.*)$/.exec(url);
  if (m) return { type: "base64", media_type: m[1], data: m[2] };
  // Anthropic also accepts a plain URL source.
  return { type: "url", url };
}

/** A reply that is nothing but calls has no text at all: `null` on the wire. */
function toAnthropicParts(content: string | ChatContentPart[] | null | undefined): AnthropicPart[] {
  if (!content) return [];
  // A block of nothing but blanks is refused.
  if (typeof content === "string") return content.trim() ? [{ type: "text", text: content }] : [];
  const parts: AnthropicPart[] = [];
  for (const p of content) {
    if (p.type === "text" && p.text?.trim()) parts.push({ type: "text", text: p.text });
    else if (p.type === "image_url" && p.image_url?.url) {
      parts.push({ type: "image", source: imageSource(p.image_url.url) });
    }
  }
  return parts;
}

interface AnthropicMessage {
  role: "user" | "assistant";
  content: AnthropicPart[];
}

/** Ids made up by other models can hold characters that are refused here. */
const callId = (id: string | undefined) => (id ?? "").replace(/[^\w-]/g, "_");

/**
 * What Claude thought before the calls it made, exactly as it came.
 *
 * `first` stood before the text of that answer, `later` between it and the
 * calls. A block without its signature was cut off and would be refused.
 */
function thoughtsOf(m: ChatMessage): { first: AnthropicPart[]; later: AnthropicPart[] } {
  const first: AnthropicPart[] = [];
  const later: AnthropicPart[] = [];
  for (const d of (m.reasoning_details ?? []) as Record<string, unknown>[]) {
    const block: AnthropicPart | null =
      d.type === "thinking" && typeof d.signature === "string"
        ? { type: "thinking", thinking: typeof d.text === "string" ? d.text : "", signature: d.signature }
        : d.type === "redacted_thinking" && typeof d.data === "string"
          ? { type: "redacted_thinking", data: d.data }
          : null;
    if (block) (later.length === 0 && d.index === first.length ? first : later).push(block);
  }
  return { first, later };
}

/**
 * Fold OpenAI-shaped messages into Anthropic's.
 *
 * Three structural differences, each of which silently breaks a conversation if
 * missed:
 *
 *   1. `system` is a top-level field, not a message role.
 *   2. Tool *results* are `user` messages carrying `tool_result` blocks, not a
 *      `tool` role.
 *   3. Consecutive same-role messages must be merged — Anthropic rejects a
 *      conversation that alternates incorrectly, and splitting tool results into
 *      one message each is the easiest way to produce that.
 */
export function toAnthropicMessages(messages: ChatMessage[], thoughts = false): {
  system: string | undefined;
  messages: AnthropicMessage[];
} {
  const systems: string[] = [];
  const out: AnthropicMessage[] = [];

  const push = (role: "user" | "assistant", parts: AnthropicPart[]) => {
    if (parts.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...parts);
    else out.push({ role, content: parts });
  };

  // Only the task in hand: older thinking may go, and Atlas shortens older turns,
  // which makes what was thought after them unreadable.
  const current = messages.findLastIndex((m) => m.role === "user");

  for (const [i, m] of messages.entries()) {
    if (m.role === "system") {
      const text = typeof m.content === "string" ? m.content : toAnthropicParts(m.content)
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n");
      if (text) systems.push(text);
      continue;
    }
    if (m.role === "tool") {
      const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
      push("user", [
        { type: "tool_result", tool_use_id: callId(m.tool_call_id), content: text },
      ]);
      continue;
    }
    if (m.role === "assistant") {
      const { first, later } = thoughts && i > current ? thoughtsOf(m) : { first: [], later: [] };
      const parts = [...first, ...toAnthropicParts(m.content), ...later];
      for (const call of m.tool_calls ?? []) {
        let input: unknown = {};
        try {
          input = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          // A half-streamed argument string is not worth failing the turn over;
          // an empty object at least keeps the tool_use block well-formed.
          input = {};
        }
        parts.push({ type: "tool_use", id: callId(call.id), name: call.function.name, input });
      }
      push("assistant", parts);
      continue;
    }
    push("user", toAnthropicParts(m.content));
  }

  // A conversation has to open with the person.
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "Go on." }] });

  return { system: systems.length ? systems.join("\n\n") : undefined, messages: out };
}

/** What a Claude model takes, by its name. An unknown one is treated as an early model. */
export function claudeTraits(model: string): {
  /** Decides itself how much to think, and takes `effort`. */
  adaptive: boolean;
  /** Thinks unless it is told not to, and some cannot be told. */
  thinksAlways: boolean;
  /** Refuses temperature, top_p and top_k. */
  noSampling: boolean;
  /** The longest answer to ask for when nobody says. */
  output: number;
} {
  const m = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d{1,2})(?!\d))?/.exec(model);
  const v = m ? Number(m[1]) + Number(m[2] ?? 0) / 100 : 0;
  return { adaptive: v >= 4.06, thinksAlways: v >= 5, noSampling: v >= 4.07, output: v >= 4 ? 32_000 : 4_096 };
}

/** Thinking counts towards the limit, so a short answer needs this much on top. */
const ROOM_TO_THINK = 8_000;
const SHORT_ANSWER = 2_000;

export function buildAnthropicBody(
  route: ModelRoute,
  p: StreamParams,
  omitTools = false,
  quirks: RouteQuirks = NO_QUIRKS,
): Record<string, unknown> {
  const { system, messages } = toAnthropicMessages(p.messages, quirks.reasoning !== "omit");
  // Catalogs write 4.6 where this interface wants 4-6.
  const model = route.model.replace(/(\d)\.(\d)/g, "$1-$2");
  const traits = claudeTraits(model);
  const thinks = traits.thinksAlways || (traits.adaptive && !!p.reasoningEffort);
  const asked = p.maxTokens ?? traits.output;
  const effort = p.reasoningEffort ?? (thinks && asked <= SHORT_ANSWER ? "low" : undefined);
  const body: Record<string, unknown> = {
    model,
    messages,
    stream: true,
    // Required by the API, so a missing value is a hard failure rather than an
    // unbounded generation.
    max_tokens: quirks.maxTokens ?? (thinks && asked < ROOM_TO_THINK ? asked + ROOM_TO_THINK : asked),
  };
  if (thinks) body.thinking = { type: "adaptive", display: "summarized" };
  if (traits.adaptive && effort) body.output_config = { effort };
  if (system) body.system = system;
  if (!traits.noSampling) {
    if (p.temperature !== undefined) body.temperature = p.temperature;
    if (p.topP !== undefined) body.top_p = p.topP;
    if (p.topK !== undefined) body.top_k = p.topK;
  }
  if (p.stop?.length) body.stop_sequences = p.stop;
  if (!omitTools && p.tools?.length) {
    // Without it a whole file is held back until it is finished, and nothing moves on the screen.
    const eager = quirks.omit.includes("eager_input_streaming") ? {} : { eager_input_streaming: true };
    body.tools = p.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters ?? { type: "object", properties: {} },
      ...eager,
    }));
    if (p.toolChoice === "none") body.tool_choice = { type: "none" };
  } else if (!omitTools) {
    // Calls that stand in the conversation have to be declared, also in a
    // request that is not to make any more of them.
    const made = new Set(messages.flatMap((m) => m.content.flatMap((b) => (b.type === "tool_use" ? [b.name] : []))));
    if (made.size) {
      body.tools = [...made].map((name) => ({ name, input_schema: { type: "object", properties: {} } }));
      body.tool_choice = { type: "none" };
    }
  }
  // Whoever goes on with a conversation pays a tenth for what was sent before.
  // A single question is not kept: writing it down costs more than sending it.
  if ((messages.length > 1 || body.tools) && !quirks.omit.includes("cache_control")) {
    const keep = { type: "ephemeral" };
    body.cache_control = keep;
    if (system) body.system = [{ type: "text", text: system, cache_control: keep }];
  }
  for (const key of quirks.omit) delete body[key];
  return body;
}

// ── Response: Anthropic SSE frames → OpenAI chunk shape ─────────────────────

/**
 * Cross-frame state for the translation.
 *
 * Anthropic streams a block's *identity* once (`content_block_start`) and then
 * only its deltas, so whether a given delta is visible text, reasoning or tool
 * arguments is knowable only by remembering what block index it belongs to.
 */
export interface FrameState {
  blocks: Record<number, { type: string; id?: string; name?: string }>;
}

export function newFrameState(): FrameState {
  return { blocks: {} };
}

/** Why it stopped, in the words the loop knows. "length" is what makes it go on writing. */
const STOPPED: Record<string, string> = {
  end_turn: "stop",
  stop_sequence: "stop",
  tool_use: "tool_calls",
  max_tokens: "length",
};

export const DECLINED = "Claude declined to answer this. Put it another way, or ask a different model.";

/** The `[DONE]` sentinel the OpenAI loop terminates on. */
const DONE = "[DONE]";

/**
 * Rewrite one SSE `data:` payload into the OpenAI chunk shape.
 *
 * Returns the payload to feed the parser, `null` to skip the frame entirely
 * (keepalives and structural frames that carry nothing), or `DONE`.
 *
 * For `"openai"` this is the identity function — the existing path is untouched.
 */
export function normalizeFrame(
  protocol: WireProtocol,
  data: string,
  state: FrameState,
): string | null {
  if (protocol !== "anthropic") return data;
  if (data === DONE) return DONE;

  let f: Record<string, unknown>;
  try {
    f = JSON.parse(data) as Record<string, unknown>;
  } catch {
    // Partial JSON across a chunk boundary. Returning the raw payload lets the
    // parser's own try/catch swallow it, exactly as it does for OpenAI.
    return data;
  }

  const type = f.type as string | undefined;

  switch (type) {
    case "ping":
    case "content_block_stop":
      return null;

    case "error":
      // Shaped so the loop's existing mid-stream error branch picks it up.
      return JSON.stringify({ error: f.error ?? { message: "Anthropic stream error" } });

    case "message_start": {
      const u = (f.message as { usage?: Record<string, number | undefined> } | undefined)?.usage;
      const kept = u?.cache_read_input_tokens ?? 0;
      // `input_tokens` leaves out what was read from or written to the cache.
      const all = (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + kept;
      if (!all) return null;
      return JSON.stringify({
        choices: [{ delta: {} }],
        usage: { prompt_tokens: all, ...(kept ? { prompt_tokens_details: { cached_tokens: kept } } : {}) },
      });
    }

    case "content_block_start": {
      const idx = (f.index as number) ?? 0;
      const block = (f.content_block ?? {}) as { type?: string; id?: string; name?: string; data?: string };
      state.blocks[idx] = { type: block.type ?? "text", id: block.id, name: block.name };
      if (block.type === "tool_use") {
        // Announce the call so the loop's accumulator has an id and a name
        // before any argument fragment arrives.
        return JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: idx,
                    id: block.id ?? "",
                    function: { name: block.name ?? "", arguments: "" },
                  },
                ],
              },
            },
          ],
        });
      }
      if (block.type === "redacted_thinking" && block.data) {
        return JSON.stringify({ choices: [{ delta: { reasoning_details: [{ type: block.type, index: idx, data: block.data }] } }] });
      }
      return null;
    }

    case "content_block_delta": {
      const idx = (f.index as number) ?? 0;
      const delta = (f.delta ?? {}) as Record<string, unknown>;
      const dType = delta.type as string | undefined;

      if (dType === "text_delta") {
        const text = delta.text as string;
        if (!text) return null;
        return JSON.stringify({ choices: [{ delta: { content: text } }] });
      }
      if (dType === "thinking_delta") {
        const text = delta.thinking as string;
        if (!text) return null;
        // The loop already reads `reasoning_content` as a separate stream.
        return JSON.stringify({
          choices: [{ delta: { reasoning_content: text, reasoning_details: [{ type: "thinking", index: idx, text }] } }],
        });
      }
      if (dType === "signature_delta") {
        return JSON.stringify({
          choices: [{ delta: { reasoning_details: [{ type: "thinking", index: idx, signature: delta.signature }] } }],
        });
      }
      if (dType === "input_json_delta") {
        const frag = delta.partial_json as string;
        if (!frag) return null;
        const block = state.blocks[idx];
        return JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: idx,
                    id: block?.id ?? "",
                    function: { name: block?.name ?? "", arguments: frag },
                  },
                ],
              },
            },
          ],
        });
      }
      return null;
    }

    case "message_delta": {
      const delta = (f.delta ?? {}) as { stop_reason?: string };
      if (delta.stop_reason === "refusal") return JSON.stringify({ error: { message: DECLINED } });
      const usage = f.usage as { output_tokens?: number } | undefined;
      const chunk: Record<string, unknown> = {
        choices: [{ delta: {}, finish_reason: delta.stop_reason ? (STOPPED[delta.stop_reason] ?? delta.stop_reason) : null }],
      };
      if (usage?.output_tokens) chunk.usage = { completion_tokens: usage.output_tokens };
      return JSON.stringify(chunk);
    }

    case "message_stop":
      // Anthropic never sends `[DONE]`; synthesising it here means the loop
      // terminates through its normal path rather than by the body running out.
      return DONE;

    default:
      return null;
  }
}
