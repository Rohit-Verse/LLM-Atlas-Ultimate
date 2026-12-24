import { describe, expect, it, vi } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import type { MessagePart } from "@/lib/agent-core/types";
import { RESUME_INSTRUCTION } from "@/lib/chat/continuation";
import type { ChatMessage } from "@/lib/chat/types";
import { EMPTY_SNAPSHOT } from "@/lib/chat/workspace/types";
import { SSEHttpError } from "@/lib/sse-client";
import { prepareTurn, type PrepareTurnInput } from "./prepare-turn";
import { createPlanGate } from "./plan-first";
import { EMPTY_RUN_METERS, type RunMeters } from "./run-store";
import {
  runChatTurn,
  type TurnCallbacks,
  type TurnSink,
} from "./run-turn";

const MODEL = "nemotron-3-ultra-550b";

async function preparedTurn(over: Partial<PrepareTurnInput> = {}) {
  return prepareTurn(
    {
      asstId: "a1",
      modelId: MODEL,
      path: [
        { id: "u1", role: "user", content: "Hi", createdAt: 0 } as ChatMessage,
        { id: "a1", role: "assistant", content: "", createdAt: 0 } as ChatMessage,
      ],
      foldSummary: null,
      conversationId: "c1",
      settings: {
        style: "default",
        aboutYou: "",
        responseGuidance: "",
        displayName: "",
        memory: false,
        skills: false,
        webSearch: true,
        github: false,
        codeExecution: false,
        atlasTools: false,
        agenticMode: "off",
        reasoningEffort: "off",
      },
      memItems: [],
      incognito: false,
      project: null,
      connectors: [],
      skillCount: 0,
      toolSupport: { negatives: {}, viaText: {} },
      now: 0,
      ...over,
    },
    {
      flag: () => false,
      workspaceSnapshot: async () => EMPTY_SNAPSHOT,
      bindWorkspace: async () => ({}) as never,
      listMemoryFiles: async () => [],
      listEnabledSkills: async () => [],
      resolveProjectContext: async () => ({ context: "", retrieved: false }),
      createExecRuntime: async () => ({}) as never,
    },
  );
}

/** A sink that records every patch and keeps the merged reply. */
function recordingSink() {
  let node = { id: "a1", role: "assistant", content: "", createdAt: 0 } as ChatMessage;
  const patches: Partial<ChatMessage>[] = [];
  const persisted: ChatMessage[] = [];
  const sink: TurnSink = {
    patch: (p) => {
      patches.push(p);
      node = { ...node, ...p };
    },
    persist: async () => {
      persisted.push({ ...node });
    },
    current: () => node,
  };
  return { sink, patches, persisted, node: () => node };
}

function callbacks(over: Partial<TurnCallbacks> = {}) {
  let meters: RunMeters = EMPTY_RUN_METERS;
  const cb: TurnCallbacks = {
    onMeters: (u) => {
      meters = u(meters);
    },
    onClock: () => {},
    onKeyRequired: vi.fn(),
    onToolsUnsupported: vi.fn(),
    onToolsViaText: vi.fn(),
    onWarning: vi.fn(),
    onComplete: vi.fn(),
    ...over,
  };
  return { cb, meters: () => meters };
}

/** One scripted response per request, in order. */
function scripted(...rounds: WireEvent[][]) {
  const bodies: Record<string, unknown>[] = [];
  let i = 0;
  const post = (body: Record<string, unknown>) => {
    bodies.push(body);
    const events = rounds[i++] ?? [{ type: "done", finishReason: "stop" }];
    return (async function* () {
      for (const e of events) yield e;
    })();
  };
  return { post, bodies };
}

describe("runChatTurn", () => {
  it("streams an answer into the sink, marks it in flight, then settles and saves it", async () => {
    const turn = await preparedTurn();
    const { post } = scripted([
      { type: "delta", text: "Hello " },
      { type: "delta", text: "there." },
      { type: "usage", promptTokens: 10, completionTokens: 3 },
      { type: "done", finishReason: "stop" },
    ]);
    const s = recordingSink();
    const { cb } = callbacks();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn,
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: cb,
    });
    expect(s.patches[0]).toEqual({ streamState: "streaming" });
    expect(s.node().content).toBe("Hello there.");
    expect(s.node().streamState).toBeUndefined();
    expect(s.node().promptTokens).toBe(10);
    // Saved before the first token and again once settled.
    expect(s.persisted.length).toBeGreaterThanOrEqual(2);
    expect(s.persisted.at(-1)?.content).toBe("Hello there.");
    expect(cb.onComplete).toHaveBeenCalledWith("Hello there.");
  });

  it("runs a tool, records it in order, and answers from its result", async () => {
    const turn = await preparedTurn();
    const { post, bodies } = scripted(
      [
        { type: "delta", text: "Let me check." },
        { type: "tool_call", id: "t1", name: "web_search", arguments: '{"search_query":"x"}' },
        { type: "done", finishReason: "tool_calls" },
      ],
      [
        { type: "delta", text: "Found it [1]." },
        { type: "done", finishReason: "stop" },
      ],
    );
    const runTool = vi.fn(async () => ({
      content: "[1] Example\nhttps://example.com\nsnippet",
      sources: [{ title: "Example", url: "https://example.com", snippet: "snippet" }],
    }));
    const s = recordingSink();
    const { cb, meters } = callbacks();
    const { tools } = await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn,
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool,
      trimTranscript: false,
      sink: s.sink,
      callbacks: cb,
    });
    expect(runTool).toHaveBeenCalledWith("web_search", '{"search_query":"x"}', "t1");
    expect(bodies).toHaveLength(2);
    expect(bodies[0].tools).toBeDefined();
    expect(tools.map((t) => t.name)).toEqual(["web_search"]);
    expect(s.node().content).toContain("Found it");
    expect(s.node().sources?.map((x) => x.url)).toEqual(["https://example.com"]);
    expect(s.node().parts?.map((p) => p.type)).toEqual(["text", "tool", "text"]);
    expect(meters().rounds).toBe(1);
  });

  it("keeps what streamed when the user presses Stop", async () => {
    const turn = await preparedTurn();
    const ctrl = new AbortController();
    const post = () =>
      (async function* (): AsyncIterable<WireEvent> {
        yield { type: "delta", text: "Partial answ" };
        ctrl.abort();
        throw new DOMException("Aborted", "AbortError");
      })();
    const s = recordingSink();
    const { cb } = callbacks();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn,
      resumeCount: 0,
      ctrl,
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: cb,
    });
    expect(s.node().content).toBe("Partial answ");
    expect(s.node().error).toBeFalsy();
    expect(s.node().streamState).toBeUndefined();
    expect(cb.onComplete).not.toHaveBeenCalled();
  });

  it("asks for a key when the route requires one, and shows the error", async () => {
    const turn = await preparedTurn();
    const post = () =>
      // eslint-disable-next-line require-yield -- it fails before it says anything
      (async function* (): AsyncIterable<WireEvent> {
        throw new SSEHttpError(402, "Add a key to use this model.", "key_required");
      })();
    const s = recordingSink();
    const { cb } = callbacks();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn,
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: cb,
    });
    expect(cb.onKeyRequired).toHaveBeenCalled();
    expect(s.node().error).toBe(true);
    expect(s.node().content).toMatch(/key/i);
  });

  it("remembers a route that took its tools through the prompt", async () => {
    const turn = await preparedTurn();
    const { post } = scripted([
      { type: "tool_protocol", protocol: "text" },
      { type: "delta", text: "ok" },
      { type: "done", finishReason: "stop" },
    ]);
    const s = recordingSink();
    const { cb } = callbacks();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn,
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: cb,
    });
    expect(cb.onToolsViaText).toHaveBeenCalled();
  });
});

describe("runChatTurn when a request fails", () => {
  const base = async (post: ReturnType<typeof scripted>["post"], s = recordingSink(), over: Partial<PrepareTurnInput> = {}) => {
    const c = callbacks();
    return {
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn: await preparedTurn(over),
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: c.cb,
      wait: { random: () => 0, sleep: async () => {} },
    };
  };
  const ok = (text: string): WireEvent[] => [{ type: "delta", text }, { type: "done", finishReason: "stop" }];

  it("asks again, in the same bubble, and never turns red on the way", async () => {
    const { post, bodies } = scripted([{ type: "error", message: "Upstream error", code: "upstream_error" }], ok("Second time lucky."));
    const s = recordingSink();
    const result = await runChatTurn(await base(post, s));
    expect(bodies).toHaveLength(2);
    expect(result.failure).toBeUndefined();
    expect(s.node().content).toBe("Second time lucky.");
    expect(s.patches.some((p) => p.error)).toBe(false);
  });

  it("keeps the tools it had run when the failure comes later", async () => {
    const { post, bodies } = scripted(
      [{ type: "tool_call", id: "t1", name: "web_search", arguments: '{"search_query":"x"}' }, { type: "done" }],
      [{ type: "error", message: "Overloaded", code: "overloaded" }],
      ok("Answer."),
    );
    const runTool = vi.fn(async () => ({ content: "found" }));
    const s = recordingSink();
    await runChatTurn({ ...(await base(post, s)), runTool });
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(bodies[2].messages)).toContain("found");
    expect(s.node().content).toBe("Answer.");
  });

  it("moves to another model, puts its name on the reply and says why", async () => {
    const { post, bodies } = scripted([{ type: "error", message: "This model was retired", code: "not_found" }], ok("Hello."));
    const s = recordingSink();
    await runChatTurn({ ...(await base(post, s)), fallbackModels: () => ["glm-5-3-flash"] });
    expect(bodies.map((b) => b.modelId)).toEqual([MODEL, "glm-5-3-flash"]);
    expect(s.node().model).toBe("glm-5-3-flash");
    expect(s.node().recoveryNote).toContain("took over");
    expect(s.node().error).toBeFalsy();
  });

  it("keeps what was written when it breaks off, and says why, without turning red", async () => {
    const { post } = scripted([
      { type: "delta", text: "The first half" },
      { type: "error", message: "Add a key", code: "key_required" },
    ]);
    const s = recordingSink();
    await runChatTurn(await base(post, s));
    expect(s.node().content).toBe("The first half");
    expect(s.node().cutShort).toBe("Add a key");
    expect(s.node().error).toBeFalsy();
  });

  it("does not retry a failure that will repeat", async () => {
    const { post, bodies } = scripted([{ type: "error", message: "Add a key", code: "key_required" }]);
    const s = recordingSink();
    const result = await runChatTurn(await base(post, s));
    expect(bodies).toHaveLength(1);
    expect(result.failure?.code).toBe("key_required");
    expect(s.node().error).toBe(true);
  });

  it("asks a model that stopped at a promise to keep it", async () => {
    const { post, bodies } = scripted(ok("Let me search for that."), ok("The answer is 4."));
    const s = recordingSink();
    await runChatTurn(await base(post, s));
    expect(bodies).toHaveLength(2);
    expect(s.node().content).toBe("The answer is 4.");
  });

  it("stops during a wait without an error the user did not cause", async () => {
    const { post } = scripted([{ type: "error", message: "Rate limited", code: "rate_limited" }]);
    const s = recordingSink();
    const o = await base(post, s);
    await runChatTurn({
      ...o,
      wait: {
        random: () => 0,
        sleep: async () => {
          o.ctrl.abort();
          throw new DOMException("Aborted", "AbortError");
        },
      },
    });
    expect(s.node().error).toBeFalsy();
    expect(s.node().streamState).toBeUndefined();
  });
});

describe("runChatTurn continuing a cut-off reply", () => {
  it("asks for the rest of a text and stitches it onto what was there", async () => {
    const { post, bodies } = scripted([
      { type: "delta", text: "and that is the answer." },
      { type: "done", finishReason: "stop" },
    ]);
    const s = recordingSink();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn: await preparedTurn(),
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: callbacks().cb,
      carryOn: { parts: [{ type: "text", text: "The first half, " }] },
    });
    const sent = bodies[0].messages as { role: string; content: string }[];
    expect(sent.at(-2)).toEqual({ role: "assistant", content: "The first half, " });
    expect(sent.at(-1)?.content).toBe(RESUME_INSTRUCTION);
    expect(s.node().content).toBe("The first half, and that is the answer.");
    expect(s.node().parts).toEqual([{ type: "text", text: "The first half, and that is the answer." }]);
  });

  const SEARCH: MessagePart = { type: "tool", id: "s1", name: "web_search", arguments: '{"search_query":"kimi"}', status: "done", result: "[1] Kimi\nhttps://kimi.example\nNew." };

  it("does not do again what was done before it was cut off", async () => {
    const { post, bodies } = scripted([{ type: "delta", text: "Kimi is new [1]." }, { type: "done", finishReason: "stop" }]);
    const s = recordingSink();
    const runTool = vi.fn(async () => ({ content: "" }));
    const turn = await preparedTurn();
    turn.cited.number({ title: "Kimi", url: "https://kimi.example", snippet: "New." });
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn,
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool,
      trimTranscript: false,
      sink: s.sink,
      callbacks: callbacks().cb,
      carryOn: { parts: [{ type: "text", text: "Let me look." }, SEARCH, { type: "tool", id: "w1", name: "web_fetch", arguments: "{", status: "writing" }] },
    });
    const sent = bodies[0].messages as { role: string; content: string; tool_call_id?: string }[];
    expect(sent.at(-1)).toMatchObject({ role: "tool", tool_call_id: "s1" });
    expect(runTool).not.toHaveBeenCalled();
    expect(s.node().content).toBe("Kimi is new [1].");
    expect(s.node().sources?.map((x) => x.url)).toEqual(["https://kimi.example"]);
    // The steps are still there, once each.
    expect(s.node().parts?.map((p) => (p.type === "tool" ? p.id : p.type))).toEqual(["text", "s1", "text"]);
    expect(s.node().toolCalls?.map((c) => c.id) ?? ["s1"]).toEqual(["s1"]);
  });

  it("goes on after the closing words of a reply a limit had ended", async () => {
    const { post, bodies } = scripted([{ type: "delta", text: "Now it is finished." }, { type: "done", finishReason: "stop" }]);
    const s = recordingSink();
    s.sink.patch({ stoppedBy: "It used up its rounds.", stopReason: "rounds" });
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn: await preparedTurn(),
      resumeCount: 1,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: callbacks().cb,
      carryOn: { parts: [SEARCH, { type: "text", text: "I got this far." }], more: "Go on where you stopped." },
    });
    expect((bodies[0].messages as { content: string }[]).at(-1)?.content).toBe("Go on where you stopped.");
    expect(s.node()).toMatchObject({ content: "Now it is finished.", stoppedBy: undefined, stopReason: undefined, resumeCount: 1 });
    expect(s.node().parts?.filter((p) => p.type === "text").map((p) => p.text)).toEqual(["I got this far.", "Now it is finished."]);
  });
});

describe("the sources of a reply", () => {
  it("are one list for all of it, in the order they are cited, also before the answer", async () => {
    const page = (n: number) => ({ title: `Page ${n}`, url: `https://${n}.example`, snippet: "" });
    const { post } = scripted(
      [{ type: "tool_call", id: "s1", name: "web_search", arguments: '{"search_query":"a"}' }, { type: "done", finishReason: "tool_calls" }],
      [{ type: "delta", text: "The second page says so [2]." }, { type: "tool_call", id: "s2", name: "web_search", arguments: '{"search_query":"b"}' }, { type: "done", finishReason: "tool_calls" }],
      [{ type: "delta", text: "Another agrees [3], a made-up one too [9]." }, { type: "done", finishReason: "stop" }],
    );
    const found = [[page(1), page(2)], [page(2), page(3)]];
    const s = recordingSink();
    const c = callbacks();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn: await preparedTurn(),
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "results", sources: found.shift() }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: c.cb,
    });
    expect(s.node().sources?.map((x) => x.title)).toEqual(["Page 2", "Page 3"]);
    expect(s.node().content).toBe("Another agrees [2], a made-up one too.");
    expect(s.node().parts?.filter((p) => p.type === "text").map((p) => p.text)).toEqual(["The second page says so [1].", "Another agrees [2], a made-up one too."]);
  });
});

describe("runChatTurn when a plan was asked for", () => {
  const PLAN = `Goal: a one-page summary of the meeting that Sam can send today.

1. Read the notes and list every decision, with who took it and by when.
2. Write the summary: three short paragraphs, decisions first, open points last.
3. Check the names and the dates against the notes, and fix what differs.

At the end there is one page, ready to send.`;

  it("puts a plan written as the answer to the person, and carries it out in the same turn", async () => {
    const { post, bodies } = scripted(
      [{ type: "delta", text: PLAN }, { type: "done", finishReason: "stop" }],
      [{ type: "delta", text: "All done." }, { type: "done", finishReason: "stop" }],
    );
    const asked = vi.fn(async () => ({ approved: true }));
    const s = recordingSink();
    await runChatTurn({
      asstId: "a1",
      modelId: MODEL,
      conversationId: "c1",
      turn: await preparedTurn(),
      resumeCount: 0,
      ctrl: new AbortController(),
      post,
      runTool: async () => ({ content: "" }),
      plan: createPlanGate({ ask: asked }),
      trimTranscript: false,
      sink: s.sink,
      callbacks: callbacks().cb,
    });
    expect(asked).toHaveBeenCalledWith(expect.stringContaining("Write the summary"));
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[1].messages)).toContain("approved the plan");
    expect(s.node().content).toBe("All done.");
  });
});
