import { adaptRequest } from "./adapt";
import { describe, expect, it } from "vitest";
import {
  buildAnthropicBody,
  endpointFor,
  newFrameState,
  normalizeFrame,
  protocolHeaders,
  toAnthropicMessages,
} from "./protocol";
import type { ChatMessage, StreamParams } from "./index";

// Anthropic is the only upstream that is not OpenAI-shaped. Rather than give the
// streaming loop a second control flow, frames are rewritten into the OpenAI
// chunk shape before the parser sees them — so these tests are really asserting
// that the loop can stay ignorant.

const route = { provider: "anthropic" as const, model: "claude-sonnet-4-6" };
const params = (over: Partial<StreamParams> = {}): StreamParams =>
  ({ modelId: "claude-sonnet-4-6", messages: [], ...over }) as StreamParams;

/** Feed a frame and get the parsed OpenAI chunk back. */
function frame(f: unknown, state = newFrameState()) {
  const out = normalizeFrame("anthropic", JSON.stringify(f), state);
  return out === null || out === "[DONE]" ? out : JSON.parse(out);
}

describe("endpointFor / protocolHeaders", () => {
  it("routes each protocol to its own endpoint", () => {
    expect(endpointFor("openai", "https://x/v1")).toBe("https://x/v1/chat/completions");
    expect(endpointFor("anthropic", "https://x/v1")).toBe("https://x/v1/messages");
  });

  it("accepts an Anthropic base URL written with or without /v1", () => {
    // `ANTHROPIC_BASE_URL` is a well-known variable that the Anthropic SDK and
    // Claude Code already set, usually to the bare root. Atlas resolves base
    // URLs from `${ID}_BASE_URL`, so that setting silently becomes Atlas's —
    // observed live, producing `https://api.anthropic.com/messages` and a 404.
    for (const base of [
      "https://api.anthropic.com",
      "https://api.anthropic.com/",
      "https://api.anthropic.com/v1",
      "https://api.anthropic.com/v1/",
    ]) {
      expect(endpointFor("anthropic", base)).toBe("https://api.anthropic.com/v1/messages");
    }
  });

  it("authenticates Anthropic with x-api-key, not a bearer token", () => {
    // Sending `Authorization: Bearer` to Anthropic is a 401, and sending
    // `x-api-key` to everyone else is too — hence the split.
    expect(protocolHeaders("anthropic", "sk-ant-abc")).toEqual({
      "x-api-key": "sk-ant-abc",
      "anthropic-version": "2023-06-01",
    });
    expect(protocolHeaders("openai", "sk-abc")).toEqual({ Authorization: "Bearer sk-abc" });
  });
});

describe("normalizeFrame on the OpenAI path", () => {
  it("is the identity function", () => {
    // The guarantee that adding Anthropic could not perturb any existing model.
    const state = newFrameState();
    const data = '{"choices":[{"delta":{"content":"hi"}}]}';
    expect(normalizeFrame("openai", data, state)).toBe(data);
    expect(normalizeFrame("openai", "[DONE]", state)).toBe("[DONE]");
    expect(normalizeFrame("openai", "not json", state)).toBe("not json");
  });
});

describe("normalizeFrame on the Anthropic path", () => {
  it("maps text deltas to OpenAI content", () => {
    expect(frame({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi" } }))
      .toEqual({ choices: [{ delta: { content: "Hi" } }] });
  });

  it("maps thinking deltas onto the separate reasoning stream", () => {
    // The loop already reads `reasoning_content` as its own stream, so extended
    // thinking lands where DeepSeek R1 and the o-series already land.
    expect(
      frame({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } }),
    ).toEqual({
      choices: [{ delta: { reasoning_content: "hmm", reasoning_details: [{ type: "thinking", index: 0, text: "hmm" }] } }],
    });
  });

  it("drops keepalives and structural frames", () => {
    expect(frame({ type: "ping" })).toBeNull();
    expect(frame({ type: "content_block_stop", index: 0 })).toBeNull();
    expect(frame({ type: "unknown_future_frame" })).toBeNull();
  });

  it("synthesises [DONE], which Anthropic never sends", () => {
    // Without this the loop would terminate by the body running out rather than
    // through its normal path.
    expect(frame({ type: "message_stop" })).toBe("[DONE]");
  });

  it("surfaces a mid-stream error in the shape the loop already handles", () => {
    expect(frame({ type: "error", error: { message: "overloaded" } })).toEqual({
      error: { message: "overloaded" },
    });
  });

  it("reports prompt and completion tokens from the two frames that carry them", () => {
    expect(frame({ type: "message_start", message: { usage: { input_tokens: 12 } } })).toEqual({
      choices: [{ delta: {} }],
      usage: { prompt_tokens: 12 },
    });
    expect(frame({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } }))
      .toEqual({
        choices: [{ delta: {}, finish_reason: "stop" }],
        usage: { completion_tokens: 5 },
      });
  });

  // THE case the cross-frame state exists for: a block's identity arrives once,
  // and every later fragment is anonymous.
  it("carries a tool call's id and name across its argument fragments", () => {
    const state = newFrameState();
    const start = frame(
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "tool_use", id: "toolu_1", name: "search" },
      },
      state,
    );
    expect(start.choices[0].delta.tool_calls[0]).toEqual({
      index: 1,
      id: "toolu_1",
      function: { name: "search", arguments: "" },
    });

    const frag = frame(
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"q":' } },
      state,
    );
    // The fragment itself names neither the call nor the tool; without the
    // remembered block it would accumulate onto an anonymous entry.
    expect(frag.choices[0].delta.tool_calls[0]).toEqual({
      index: 1,
      id: "toolu_1",
      function: { name: "search", arguments: '{"q":' },
    });
  });

  it("lets a partial JSON payload through for the parser's own catch", () => {
    const state = newFrameState();
    expect(normalizeFrame("anthropic", '{"type":"content_bl', state)).toBe('{"type":"content_bl');
  });
});

describe("toAnthropicMessages", () => {
  it("lifts system messages into the top-level field", () => {
    const { system, messages } = toAnthropicMessages([
      { role: "system", content: "Be terse." },
      { role: "user", content: "Hi" },
    ] as ChatMessage[]);
    expect(system).toBe("Be terse.");
    expect(messages).toEqual([{ role: "user", content: [{ type: "text", text: "Hi" }] }]);
  });

  it("turns tool results into user messages carrying tool_result blocks", () => {
    const { messages } = toAnthropicMessages([
      { role: "tool", tool_call_id: "toolu_1", content: "42" },
    ] as ChatMessage[]);
    expect(messages).toEqual([
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "42" }] },
    ]);
  });

  it("merges consecutive same-role messages", () => {
    // Anthropic rejects a conversation whose roles do not alternate, and two
    // tool results in a row is the ordinary way to produce that.
    const { messages } = toAnthropicMessages([
      { role: "tool", tool_call_id: "a", content: "1" },
      { role: "tool", tool_call_id: "b", content: "2" },
    ] as ChatMessage[]);
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toHaveLength(2);
  });

  it("converts assistant tool_calls into tool_use blocks with parsed input", () => {
    const { messages } = toAnthropicMessages([
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "toolu_1", type: "function", function: { name: "search", arguments: '{"q":"x"}' } },
        ],
      },
    ] as ChatMessage[]);
    expect(messages.at(-1)!.content).toEqual([
      { type: "tool_use", id: "toolu_1", name: "search", input: { q: "x" } },
    ]);
  });

  it("does not fail a turn over half-streamed tool arguments", () => {
    const { messages } = toAnthropicMessages([
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "t", type: "function", function: { name: "s", arguments: '{"q":' } }],
      },
    ] as ChatMessage[]);
    expect(messages.at(-1)!.content[0]).toMatchObject({ type: "tool_use", input: {} });
  });
});

describe("buildAnthropicBody", () => {
  it("declares the tools a conversation has used, also when no more calls are wanted", () => {
    const used = params({
      messages: [
        { role: "user", content: "hi" },
        { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "web_search", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "c1", content: "found" },
        { role: "user", content: "answer now" },
      ],
    } as unknown as Partial<StreamParams>);
    expect(buildAnthropicBody(route, used)).toMatchObject({ tools: [{ name: "web_search" }], tool_choice: { type: "none" } });
    expect((buildAnthropicBody(route, used).messages as { content: unknown[] }[])[1].content).toEqual([{ type: "tool_use", id: "c1", name: "web_search", input: {} }]);
    expect(buildAnthropicBody(route, params())).not.toHaveProperty("tools");
    expect(buildAnthropicBody(route, params())).not.toHaveProperty("tool_choice");
  });

  it("always sends max_tokens, which the API requires", () => {
    // OpenAI treats it as optional, so a body built from the same params would
    // otherwise be rejected outright.
    expect(buildAnthropicBody(route, params()).max_tokens).toBe(32_000);
    expect(buildAnthropicBody(route, params({ maxTokens: 100 })).max_tokens).toBe(100);
  });

  it("renames stop to stop_sequences", () => {
    expect(buildAnthropicBody(route, params({ stop: ["END"] })).stop_sequences).toEqual(["END"]);
  });

  it("reshapes tools into Anthropic's input_schema form", () => {
    const body = buildAnthropicBody(
      route,
      params({
        tools: [
          {
            type: "function",
            function: { name: "search", description: "d", parameters: { type: "object" } },
          },
        ],
      }),
    );
    expect(body.tools).toEqual([
      { name: "search", description: "d", input_schema: { type: "object" }, eager_input_streaming: true },
    ]);
  });

  it("omits tools when asked, for the retry-without-tools path", () => {
    const body = buildAnthropicBody(
      route,
      params({ tools: [{ type: "function", function: { name: "s" } }] }),
      true,
    );
    expect(body.tools).toBeUndefined();
  });

  describe("today's models", () => {
    const opus = { provider: "anthropic", model: "claude-opus-5.6" } as Parameters<typeof buildAnthropicBody>[0];
    const older = { provider: "anthropic", model: "claude-haiku-4-5-20251001" } as typeof opus;
    const tools = [{ type: "function" as const, function: { name: "s" } }];

    it("writes the name the way the interface wants it, and leaves out what it refuses", () => {
      const body = buildAnthropicBody(opus, params({ temperature: 0.2, topP: 0.9, topK: 4 }));
      expect(body).toMatchObject({ model: "claude-opus-5-6", max_tokens: 32_000, thinking: { type: "adaptive", display: "summarized" } });
      for (const k of ["temperature", "top_p", "top_k", "output_config"]) expect(body).not.toHaveProperty(k);
    });
    it("leaves an older model as it was", () => {
      const body = buildAnthropicBody(older, params({ temperature: 0.2, maxTokens: 300, reasoningEffort: "high" }));
      expect(body).toMatchObject({ temperature: 0.2, max_tokens: 300 });
      expect(body).not.toHaveProperty("thinking");
      expect(body).not.toHaveProperty("output_config");
    });
    it("leaves room to think in front of a short answer", () => {
      expect(buildAnthropicBody(opus, params({ maxTokens: 300 }))).toMatchObject({ max_tokens: 8_300, output_config: { effort: "low" } });
      expect(buildAnthropicBody(opus, params({ maxTokens: 300, reasoningEffort: "high" }))).toMatchObject({ output_config: { effort: "high" } });
      expect(buildAnthropicBody(opus, params({ maxTokens: 9_000 }), false, { omit: [], maxTokens: 700 }).max_tokens).toBe(700);
    });
    it("keeps a conversation at hand, and not a single question", () => {
      expect(buildAnthropicBody(opus, params())).not.toHaveProperty("cache_control");
      const body = buildAnthropicBody(opus, params({ tools, messages: [{ role: "system", content: "S" }, { role: "user", content: "q" }] }));
      expect(body.cache_control).toEqual({ type: "ephemeral" });
      expect(body.system).toEqual([{ type: "text", text: "S", cache_control: { type: "ephemeral" } }]);
    });
    it("does without what a gateway in between does not know", () => {
      const body = buildAnthropicBody(opus, params({ tools }), false, { omit: ["eager_input_streaming", "cache_control", "thinking"] });
      expect(body.tools).toEqual([{ name: "s", description: undefined, input_schema: { type: "object", properties: {} } }]);
      expect(body).not.toHaveProperty("cache_control");
      expect(body).not.toHaveProperty("thinking");
    });
  });

  describe("what it thought between two calls", () => {
    const thought = (index: number, text: string, signature?: string) => ({ type: "thinking", index, text, ...(signature ? { signature } : {}) });
    const call = (id: string) => [{ id, type: "function" as const, function: { name: "s", arguments: "{}" } }];
    const talk = [
      { role: "user", content: "one" },
      { role: "assistant", content: null, tool_calls: call("a"), reasoning_details: [thought(0, "old", "sig-old")] },
      { role: "tool", tool_call_id: "a", content: "r" },
      { role: "user", content: "two" },
      { role: "assistant", content: "Looking.", tool_calls: call("functions.s:1"), reasoning_details: [thought(0, "", "sig-1"), { type: "redacted_thinking", index: 1, data: "x" }, thought(3, "then", "sig-3"), thought(5, "cut off")] },
      { role: "tool", tool_call_id: "functions.s:1", content: "r" },
    ] as Parameters<typeof toAnthropicMessages>[0];

    it("goes back exactly as it came, for the task in hand only", () => {
      const { messages } = toAnthropicMessages(talk, true);
      expect(messages[1].content).toEqual([{ type: "tool_use", id: "a", name: "s", input: {} }]);
      expect(messages[3].content).toEqual([
        { type: "thinking", thinking: "", signature: "sig-1" },
        { type: "redacted_thinking", data: "x" },
        { type: "text", text: "Looking." },
        { type: "thinking", thinking: "then", signature: "sig-3" },
        { type: "tool_use", id: "functions_s_1", name: "s", input: {} },
      ]);
      expect(messages[4].content).toEqual([{ type: "tool_result", tool_use_id: "functions_s_1", content: "r" }]);
    });
    it("stays away once it was refused", () => {
      const sent = buildAnthropicBody(route, params({ messages: talk }));
      expect(JSON.stringify(sent)).toContain("sig-1");
      const refusal = "messages.3.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.";
      const quirks = adaptRequest(400, refusal, sent, { omit: [] })!;
      expect(quirks.reasoning).toBe("omit");
      expect(JSON.stringify(buildAnthropicBody(route, params({ messages: talk }), false, quirks))).not.toContain("sig-");
    });
    it("carries the signature through the stream", () => {
      expect(frame({ type: "content_block_delta", index: 2, delta: { type: "signature_delta", signature: "abc" } }))
        .toEqual({ choices: [{ delta: { reasoning_details: [{ type: "thinking", index: 2, signature: "abc" }] } }] });
    });
  });

  it("opens with the person and leaves out empty text", () => {
    const { messages } = toAnthropicMessages([{ role: "assistant", content: "Hello" }, { role: "user", content: "  " }, { role: "user", content: "q" }]);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[2].content).toEqual([{ type: "text", text: "q" }]);
  });

  it("says why it stopped in the words the loop knows", () => {
    const why = (stop_reason: string) => (frame({ type: "message_delta", delta: { stop_reason } }) as { choices?: { finish_reason: string }[]; error?: { message: string } });
    expect(["end_turn", "tool_use", "max_tokens"].map((r) => why(r).choices![0].finish_reason)).toEqual(["stop", "tool_calls", "length"]);
    expect(why("refusal").error!.message).toMatch(/declined/);
  });

  it("counts what came from the cache", () => {
    expect(frame({ type: "message_start", message: { usage: { input_tokens: 5, cache_read_input_tokens: 90, cache_creation_input_tokens: 10 } } }))
      .toEqual({ choices: [{ delta: {} }], usage: { prompt_tokens: 105, prompt_tokens_details: { cached_tokens: 90 } } });
  });
});
