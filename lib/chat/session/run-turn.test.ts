import { describe, expect, it, vi } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import type { ChatMessage } from "@/lib/chat/types";
import { EMPTY_SNAPSHOT } from "@/lib/chat/workspace/types";
import { SSEHttpError } from "@/lib/sse-client";
import { prepareTurn, type PrepareTurnInput } from "./prepare-turn";
import { EMPTY_RUN_METERS, type RunMeters } from "./run-store";
import {
  INTERRUPTED_INSTRUCTION,
  runChatTurn,
  runChatTurnWithRetry,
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
      agenticOverride: null,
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
      openArtifact: null,
      artifactFiles: [],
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
    onWorkspaceChanged: vi.fn(),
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

describe("runChatTurnWithRetry", () => {
  const base = async (post: ReturnType<typeof scripted>["post"], s = recordingSink()) => ({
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
  });

  it("tries again after a transient failure that showed nothing, in the same bubble", async () => {
    const { post, bodies } = scripted(
      [{ type: "error", message: "Upstream error", code: "upstream_error" }],
      [
        { type: "delta", text: "Second time lucky." },
        { type: "done", finishReason: "stop" },
      ],
    );
    const s = recordingSink();
    const waits: number[] = [];
    const result = await runChatTurnWithRetry(await base(post, s), {
      onRetry: (attempt, _max, until) => {
        if (attempt) waits.push(attempt);
        void until;
      },
      random: () => 0,
      // Keep the test fast: one retry, and a real (short) backoff is fine.
    });
    expect(bodies).toHaveLength(2);
    expect(waits).toEqual([2]);
    expect(result.failure).toBeUndefined();
    expect(s.node().content).toBe("Second time lucky.");
    expect(s.node().error).toBeFalsy();
  }, 10_000);

  it("does not retry a failure that will repeat", async () => {
    const { post, bodies } = scripted([
      { type: "error", message: "Add a key", code: "key_required" },
    ]);
    const s = recordingSink();
    const result = await runChatTurnWithRetry(await base(post, s));
    expect(bodies).toHaveLength(1);
    expect(result.failure?.code).toBe("key_required");
    expect(s.node().error).toBe(true);
  });

  it("leaves the error in place when stopped during the wait", async () => {
    const { post } = scripted([{ type: "error", message: "Rate limited", code: "rate_limited" }]);
    const s = recordingSink();
    const o = await base(post, s);
    const result = await runChatTurnWithRetry(o, { onRetry: (a) => a && o.ctrl.abort() });
    expect(result.failure?.code).toBe("rate_limited");
    expect(s.node().content).toBe("Rate limited");
    expect(s.node().error).toBe(true);
  });
});

describe("runChatTurn continuing a cut-off reply", () => {
  it("asks for the rest and stitches it onto what was there", async () => {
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
      continueFrom: "The first half, ",
    });
    const sent = bodies[0].messages as { role: string; content: string }[];
    expect(sent.at(-2)).toEqual({ role: "assistant", content: "The first half, " });
    expect(sent.at(-1)?.content).toBe(INTERRUPTED_INSTRUCTION);
    expect(s.node().content).toBe("The first half, and that is the answer.");
  });
});
