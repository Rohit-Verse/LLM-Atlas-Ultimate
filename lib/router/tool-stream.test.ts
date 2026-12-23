import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeModel, makeSnapshot } from "@/lib/catalog/__fixtures__/snapshots";
import { installSnapshot, resetSnapshot } from "@/lib/catalog/snapshot";
import { resetLedgerMemory } from "@/lib/quota";
import { AGENT_GRADE_FREE, AUTO_FREE_MODEL_ID } from "@/lib/catalog/agent-tier";
import { forgetQuirks } from "./adapt";
import { streamChatEvents, type RouterEvent, type StreamParams } from "./index";

// How tool calls come off the wire: identified, streamed, and — when a route
// will not take `tools` at all — carried through the prompt instead.

function sse(frames: unknown[]): Response {
  const enc = new TextEncoder();
  const chunks = [...frames.map((f) => `data: ${JSON.stringify(f)}\n\n`), "data: [DONE]\n\n"];
  let i = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (i >= chunks.length) return c.close();
        c.enqueue(enc.encode(chunks[i++]));
      },
    }),
    { status: 200 },
  );
}

const toolDelta = (tc: Record<string, unknown>) => ({ choices: [{ delta: { tool_calls: [tc] } }] });
const text = (content: string) => ({ choices: [{ delta: { content } }] });

const model = makeModel({
  id: "one-route",
  name: "One Route",
  routes: [{ provider: "nvidia", model: "acme/one" }],
});

const TOOLS: StreamParams["tools"] = [
  { type: "function", function: { name: "read_file", parameters: { type: "object" } } },
  { type: "function", function: { name: "grep" } },
];

async function run(extra: Partial<StreamParams> = {}): Promise<RouterEvent[]> {
  const out: RouterEvent[] = [];
  for await (const ev of streamChatEvents({
    modelId: "one-route",
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
    ],
    tools: TOOLS,
    ...extra,
  })) {
    out.push(ev);
  }
  return out;
}

const realFetch = globalThis.fetch;
let bodies: Record<string, any>[] = [];

function respond(...responses: Response[]) {
  bodies = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const r = responses.shift();
    if (!r) throw new Error("unexpected fetch");
    return r;
  }) as unknown as typeof fetch;
}

const calls = (events: RouterEvent[]) =>
  events.flatMap((e) => (e.type === "tool_call" ? [e.call] : []));

beforeEach(() => {
  resetLedgerMemory();
  forgetQuirks();
  resetSnapshot();
  installSnapshot(makeSnapshot([model]));
  process.env.NVIDIA_API_KEY = "nvapi-test";
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.LOCAL_BASE_URL;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  resetSnapshot();
});

describe("native tool calls", () => {
  it("announces a call, streams its arguments, then emits it whole", async () => {
    respond(
      sse([
        toolDelta({ index: 0, id: "c1", function: { name: "read_file", arguments: "" } }),
        toolDelta({ index: 0, function: { arguments: '{"path":' } }),
        toolDelta({ index: 0, function: { arguments: '"a.ts"}' } }),
      ]),
    );
    const events = await run();
    expect(events.filter((e) => e.type !== "done")).toEqual([
      { type: "tool_call_start", id: "c1", index: 0, name: "read_file" },
      { type: "tool_call_delta", id: "c1", argsDelta: '{"path":' },
      { type: "tool_call_delta", id: "c1", argsDelta: '"a.ts"}' },
      { type: "tool_call", call: { id: "c1", name: "read_file", arguments: '{"path":"a.ts"}' } },
    ]);
  });

  it("generates an id when the provider sends none, and uses it consistently", async () => {
    respond(
      sse([
        toolDelta({ index: 0, function: { name: "read_file", arguments: "{" } }),
        toolDelta({ index: 0, function: { arguments: "}" } }),
      ]),
    );
    const events = await run();
    const start = events.find((e) => e.type === "tool_call_start");
    const [call] = calls(events);
    expect(call.id).toMatch(/^call_[a-z0-9]{12}$/);
    expect(start).toMatchObject({ id: call.id });
    expect(events.filter((e) => e.type === "tool_call_delta").every((e) => "id" in e && e.id === call.id)).toBe(true);
  });

  it("gives two id-less calls different ids", async () => {
    respond(
      sse([
        toolDelta({ index: 0, function: { name: "read_file", arguments: "{}" } }),
        toolDelta({ index: 1, function: { name: "grep", arguments: "{}" } }),
      ]),
    );
    const [a, b] = calls(await run());
    expect(a.id).not.toBe(b.id);
  });

  // The regression: `tc.index ?? 0` read a missing index as zero, so parallel
  // calls from a host that omits it were merged into one call whose arguments
  // were two JSON objects back to back.
  it("keeps parallel calls apart when the provider omits `index`", async () => {
    respond(
      sse([
        toolDelta({ id: "a", function: { name: "read_file", arguments: '{"path":"1"}' } }),
        toolDelta({ id: "b", function: { name: "grep", arguments: '{"q":' } }),
        toolDelta({ function: { arguments: '"x"}' } }),
      ]),
    );
    expect(calls(await run())).toEqual([
      { id: "a", name: "read_file", arguments: '{"path":"1"}' },
      { id: "b", name: "grep", arguments: '{"q":"x"}' },
    ]);
  });

  it("keeps interleaved indexed fragments with their own call", async () => {
    respond(
      sse([
        toolDelta({ index: 0, id: "a", function: { name: "read_file", arguments: '{"p' } }),
        toolDelta({ index: 1, id: "b", function: { name: "grep", arguments: '{"q' } }),
        toolDelta({ index: 0, function: { arguments: '":1}' } }),
        toolDelta({ index: 1, function: { arguments: '":2}' } }),
      ]),
    );
    expect(calls(await run()).map((c) => c.arguments)).toEqual(['{"p":1}', '{"q":2}']);
  });

  it("emits exactly one whole call per call, after its deltas and before done", async () => {
    respond(
      sse([
        text("Looking."),
        toolDelta({ index: 0, id: "a", function: { name: "read_file", arguments: "{}" } }),
      ]),
    );
    const types = (await run()).map((e) => e.type);
    expect(types).toEqual(["token", "tool_call_start", "tool_call_delta", "tool_call", "done"]);
  });

  it("salvages a call the model wrote into its answer instead of calling natively", async () => {
    respond(sse([text("On it.\n<tool_call>"), text('{"name":"grep","arguments":{"q":"x"}}</tool_call>')]));
    const events = await run();
    expect(events).toContainEqual({ type: "token", text: "On it.\n" });
    expect(calls(events)).toEqual([{ id: expect.any(String), name: "grep", arguments: '{"q":"x"}' }]);
    expect(events.at(-1)).toEqual({ type: "done", finishReason: "tool_calls" });
    // Never shown as markup.
    expect(events.some((e) => e.type === "token" && e.text.includes("tool_call"))).toBe(false);
  });

  it("does not parse envelopes when no tools were offered", async () => {
    const src = '<tool_call>{"name":"grep","arguments":{}}</tool_call>';
    respond(sse([text(src)]));
    const events = await run({ tools: undefined });
    expect(events).toContainEqual({ type: "token", text: src });
    expect(calls(events)).toEqual([]);
  });
});

describe("text protocol", () => {
  const rejected = () =>
    new Response('{"message":"This model does not support function calling."}', { status: 400 });

  it("auto: a route that rejects tools is retried with them in the prompt", async () => {
    respond(rejected(), sse([text('<tool_call>{"name":"read_file","arguments":{"path":"a"}}</tool_call>')]));
    const events = await run({ toolProtocol: "auto" });

    expect(bodies[0].tools).toBeDefined();
    expect(bodies[1].tools).toBeUndefined();
    expect(bodies[1].messages[0].content).toMatch(/^sys\n\n# Tools/);
    expect(bodies[1].messages[0].content).toContain('"name":"read_file"');
    expect(bodies[1].model).toBe(bodies[0].model);

    expect(events[0]).toEqual({ type: "tool_protocol", protocol: "text" });
    expect(events.some((e) => e.type === "capability")).toBe(false);
    expect(calls(events)).toEqual([{ id: expect.any(String), name: "read_file", arguments: '{"path":"a"}' }]);
  });

  it("native (default): the same rejection still drops tools and says so", async () => {
    respond(rejected(), sse([text("answered")]));
    const events = await run();
    expect(events[0]).toEqual({ type: "capability", capability: "tools", supported: false });
    expect(events.some((e) => e.type === "tool_protocol")).toBe(false);
    expect(bodies[1].messages[0].content).toBe("sys");
  });

  it("text: skips the native attempt entirely", async () => {
    respond(sse([text('{"name":"grep","arguments":{"q":"x"}}')]));
    const events = await run({ toolProtocol: "text" });
    expect(bodies).toHaveLength(1);
    expect(bodies[0].tools).toBeUndefined();
    expect(events[0]).toEqual({ type: "tool_protocol", protocol: "text" });
    // A bare JSON call object is accepted here, where the model was told to.
    expect(calls(events)).toEqual([{ id: expect.any(String), name: "grep", arguments: '{"q":"x"}' }]);
  });

  it("rewrites prior tool history so the route never sees native tool messages", async () => {
    respond(sse([text("done")]));
    await run({
      toolProtocol: "text",
      messages: [
        { role: "user", content: "read a" },
        {
          role: "assistant",
          content: "",
          tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } }],
        },
        { role: "tool", tool_call_id: "c1", content: "AAA" },
      ],
    });
    const sent = bodies[0].messages as { role: string; content: string; tool_calls?: unknown }[];
    expect(sent.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(sent.some((m) => m.tool_calls)).toBe(false);
    expect(sent[2].content).toContain("<tool_call>");
    expect(sent[3].content).toBe('<tool_response name="read_file">\nAAA\n</tool_response>');
  });

  it("an ordinary answer in text mode streams as an ordinary answer", async () => {
    respond(sse([text("Hello "), text("there.")]));
    const events = await run({ toolProtocol: "text" });
    expect(events.filter((e) => e.type === "token")).toEqual([
      { type: "token", text: "Hello " },
      { type: "token", text: "there." },
    ]);
    expect(events.at(-1)).toEqual({ type: "done", finishReason: undefined });
  });
});

describe("auto-free", () => {
  const TOOLS_CAP = { toolUse: true, structuredOutput: false, reasoning: false, caching: false };
  const [A, B] = AGENT_GRADE_FREE;
  const tierA = makeModel({ id: A, capabilities: TOOLS_CAP, routes: [{ provider: "nvidia", model: "tier/a" }] });
  const tierB = makeModel({ id: B, capabilities: TOOLS_CAP, routes: [{ provider: "nvidia", model: "tier/b" }] });

  beforeEach(() => {
    resetSnapshot();
    installSnapshot(makeSnapshot([tierA, tierB]));
  });

  it("dials the best tier model and names it", async () => {
    respond(sse([text("hello")]));
    const events = await run({ modelId: AUTO_FREE_MODEL_ID, tools: undefined });
    expect(bodies[0].model).toBe("tier/a");
    expect(events[0]).toEqual({ type: "provider", provider: "nvidia", model: A });
  });

  it("moves to the next tier model when the first fails", async () => {
    respond(new Response("rate limited", { status: 429 }), sse([text("from b")]));
    const events = await run({ modelId: AUTO_FREE_MODEL_ID, tools: undefined });
    expect(bodies.map((b) => b.model)).toEqual(["tier/a", "tier/b"]);
    expect(events).toContainEqual({ type: "provider", provider: "nvidia", model: B });
    expect(events).toContainEqual({ type: "token", text: "from b" });
  });

  it("fails clearly when no tier model can be served", async () => {
    delete process.env.NVIDIA_API_KEY;
    await expect(run({ modelId: AUTO_FREE_MODEL_ID })).rejects.toMatchObject({
      code: "no_provider_configured",
    });
  });
});

describe("a route with its own ideas about the request", () => {
  const refuse = (message: string, status = 400) => new Response(JSON.stringify({ error: { message } }), { status });
  const answer = () => sse([text("ok")]);

  it("retries without the field it named, and leaves the field out from then on", async () => {
    respond(refuse("Unsupported value: 'temperature' does not support 0.7 with this model."), answer(), answer());
    await run();
    expect(bodies[0].temperature).toBeDefined();
    expect(bodies[1].temperature).toBeUndefined();
    await run();
    expect(bodies).toHaveLength(3);
    expect(bodies[2].temperature).toBeUndefined();
    // Nothing else was given up along the way.
    expect(bodies[2].tools).toHaveLength(2);
  });

  it("fits the output limit to what is left of the window, for this request only", async () => {
    const tooLong = "max_tokens is too large: 32000. This model's maximum context length is 32768 tokens and your request has 8000 input tokens";
    respond(refuse(tooLong), answer(), answer());
    await run({ maxTokens: 32_000 });
    expect(bodies[1].max_tokens).toBe(32_768 - 8_000 - 64);
    await run({ maxTokens: 32_000 });
    expect(bodies[2].max_tokens).toBe(32_000);
  });

  it("sends the model's thinking back with its calls", async () => {
    respond(answer());
    await run({
      messages: [
        { role: "user", content: "hi" },
        {
          role: "assistant",
          content: "",
          reasoning_content: "plan",
          tool_calls: [{ id: "c", type: "function", function: { name: "grep", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "c", content: "r" },
      ],
    });
    expect(bodies[0].messages[1].reasoning_content).toBe("plan");
  });
});

describe("what a host leaves in the text", () => {
  it("moves a think block to the reasoning stream", async () => {
    respond(sse([text("<thi"), text("nk>hm</think>\n\nFo"), text("ur.")]));
    const events = await run();
    expect(events.flatMap((e) => (e.type === "reasoning" ? [e.text] : [])).join("")).toBe("hm");
    expect(events.flatMap((e) => (e.type === "token" ? [e.text] : [])).join("")).toBe("Four.");
  });

  it("announces a call written as text while its arguments are still coming", async () => {
    respond(sse([text('<tool_call>{"name":"read_file","arg'), text('uments":{"path":"a"}}</tool_call>')]));
    const events = await run();
    expect(events.map((e) => e.type)).toEqual(["tool_call_start", "tool_call", "done"]);
    expect(calls(events)).toEqual([{ id: (events[0] as { id: string }).id, name: "read_file", arguments: '{"path":"a"}' }]);
  });

  it("passes signed reasoning and call signatures on, to be returned", async () => {
    respond(
      sse([
        { choices: [{ delta: { reasoning_details: [{ type: "reasoning.text", index: 0, text: "a" }] } }] },
        { choices: [{ delta: { reasoning_details: [{ type: "reasoning.text", index: 0, text: "b", signature: "s" }] } }] },
        toolDelta({ index: 0, id: "c1", function: { name: "grep", arguments: "{}" }, extra_content: { google: { thought_signature: "t" } } }),
      ]),
    );
    const events = await run();
    expect(events.find((e) => e.type === "reasoning_details")).toEqual({
      type: "reasoning_details",
      details: [{ type: "reasoning.text", index: 0, text: "ab", signature: "s" }],
    });
    expect(calls(events)[0].extra_content).toEqual({ google: { thought_signature: "t" } });
  });
});
