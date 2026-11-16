import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";

// The Code agent, end to end against a real (in-memory) workspace, with only
// the model scripted. This is the seam: prompt and toolset in, events and file
// changes out.

const script: { rounds: WireEvent[][]; bodies: any[] } = { rounds: [], bodies: [] };

vi.mock("@/lib/sse-client", () => ({
  SSEHttpError: class SSEHttpError extends Error {},
  postSSE: (_url: string, body: unknown) => {
    script.bodies.push(JSON.parse(JSON.stringify(body)));
    const events = script.rounds.shift() ?? [{ type: "delta", text: "done" }];
    return (async function* () {
      for (const e of events) yield e;
    })();
  },
}));

import { runAgent, type AgentRunOptions, type AgentUiEvent } from "./agent";
import { createMemoryWorkspace, type Workspace } from "./workspace";

const call = (id: string, name: string, args: unknown): WireEvent => ({
  type: "tool_call",
  id,
  name,
  arguments: JSON.stringify(args),
});
const say = (text: string): WireEvent => ({ type: "delta", text });

let ws: Workspace;
let events: AgentUiEvent[];

function run(over: Partial<AgentRunOptions> = {}) {
  return runAgent({
    goal: "do it",
    history: [],
    modelId: "m",
    workspace: ws,
    keyHeaders: {},
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
    ...over,
  });
}

const types = () => events.map((e) => e.type);

beforeEach(() => {
  script.rounds = [];
  script.bodies = [];
  events = [];
  ws = createMemoryWorkspace({ "a.txt": "alpha", "b.txt": "beta" });
});

describe("runAgent", () => {
  it("answers in plain text with no tools", async () => {
    script.rounds = [[say("Hello.")]];
    const history = await run();
    expect(types()).toEqual(["assistant_start", "text", "assistant_done", "done"]);
    expect(events.at(-1)).toEqual({ type: "done", summary: "Hello." });
    expect(history).toEqual([
      { role: "user", content: "do it" },
      { role: "assistant", content: "Hello." },
    ]);
  });

  it("edits a file through the workspace and reports the change", async () => {
    script.rounds = [
      [say("Editing."), call("c1", "edit_file", { path: "a.txt", old_string: "alpha", new_string: "ALPHA" })],
      [say("Changed a.txt.")],
    ];
    const history = await run();
    expect(await ws.readFile("a.txt")).toBe("ALPHA");
    const done = events.find((e) => e.type === "tool_done");
    expect(done).toMatchObject({ id: "c1", change: { path: "a.txt", before: "alpha", after: "ALPHA" } });
    // Each model request is its own assistant row, as the store expects.
    expect(types().filter((t) => t === "assistant_start")).toHaveLength(2);
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(history[1]).toMatchObject({ content: "Editing.", tool_calls: [{ id: "c1" }] });
  });

  it("sends the system prompt, the toolset and tool_choice with a tools round", async () => {
    script.rounds = [[say("ok")]];
    await run();
    const body = script.bodies[0];
    expect(body.messages[0].role).toBe("system");
    expect(body.tools.map((t: any) => t.function.name)).toEqual(
      expect.arrayContaining(["read_file", "edit_file", "run_command", "spawn_subagent"]),
    );
    expect(body.toolChoice).toBe("auto");
  });

  it("plan mode offers only read-only tools", async () => {
    script.rounds = [[say("plan")]];
    await run({ mode: "plan" });
    const names = script.bodies[0].tools.map((t: any) => t.function.name);
    expect(names).not.toContain("write_file");
    expect(names).not.toContain("run_command");
    expect(names).toContain("read_file");
  });

  describe("the gate", () => {
    const write = [call("c1", "write_file", { path: "new.txt", content: "x" })];

    it("refuses a denied tool and tells the model why", async () => {
      script.rounds = [write, [say("ok")]];
      const history = await run({ policy: { write_file: "deny" } });
      expect(await ws.exists("new.txt")).toBe(false);
      expect(events.find((e) => e.type === "tool_done")).toMatchObject({ isError: true, display: "denied by policy" });
      expect(history.find((m) => m.role === "tool")?.content).toContain("disabled by the user's tool policy");
    });

    it("asks, and writes only when approved", async () => {
      script.rounds = [write, [say("ok")]];
      const requestApproval = vi.fn(async () => true);
      await run({ policy: { write_file: "ask" }, requestApproval });
      expect(requestApproval).toHaveBeenCalledWith("write_file", expect.stringContaining("new.txt"));
      expect(await ws.readFile("new.txt")).toBe("x");
    });

    it("does not write when the user declines", async () => {
      script.rounds = [write, [say("ok")]];
      await run({ policy: { write_file: "ask" }, requestApproval: async () => false });
      expect(await ws.exists("new.txt")).toBe(false);
      expect(events.find((e) => e.type === "tool_done")).toMatchObject({ display: "declined by user" });
    });

    it("blocks a call matching a pre-hook pattern", async () => {
      script.rounds = [[call("c1", "run_command", { command: "rm -rf /" })], [say("ok")]];
      await run({ hooks: [{ id: "h", event: "pre", toolMatch: "run_command", pattern: "rm\\s+-rf", enabled: true } as never] });
      expect(events.find((e) => e.type === "tool_done")).toMatchObject({ isError: true, display: "blocked by hook" });
    });
  });

  it("runs read-only calls together and keeps results in call order", async () => {
    let live = 0;
    let peak = 0;
    const slow: Workspace = {
      ...ws,
      kind: "memory",
      listFiles: () => ws.listFiles(),
      writeFile: (p, c) => ws.writeFile(p, c),
      deleteFile: (p) => ws.deleteFile(p),
      exists: (p) => ws.exists(p),
      exec: (c) => ws.exec(c),
      killActive: () => {},
      onServerReady: () => {},
      readFile: async (p) => {
        live++;
        peak = Math.max(peak, live);
        await new Promise((r) => setTimeout(r, p === "a.txt" ? 25 : 5));
        live--;
        return ws.readFile(p);
      },
    };
    script.rounds = [
      [call("c1", "read_file", { path: "a.txt" }), call("c2", "read_file", { path: "b.txt" })],
      [say("ok")],
    ];
    const history = await run({ workspace: slow });
    expect(peak).toBe(2);
    expect(history.filter((m) => m.role === "tool").map((m) => m.tool_call_id)).toEqual(["c1", "c2"]);
  });

  it("gets a final answer instead of an error when it reaches the round cap", async () => {
    script.rounds = [
      [call("c1", "read_file", { path: "a.txt" })],
      [say("Here is what I found.")],
    ];
    await run({ maxIterations: 1 });
    // The last request carries no tools, and says so.
    expect(script.bodies[1].tools).toBeUndefined();
    expect(script.bodies[1].messages.at(-1).content).toContain("no more tool calls");
    expect(events.at(-1)).toEqual({ type: "done", summary: "Here is what I found." });
  });

  it("reports the cap when the model keeps asking for tools anyway", async () => {
    script.rounds = [[call("c1", "read_file", { path: "a.txt" })], [call("c2", "read_file", { path: "b.txt" })]];
    await run({ maxIterations: 1 });
    expect(events.at(-1)).toMatchObject({ type: "error", code: "iteration_cap" });
  });

  it("resumes an answer cut off at the output limit", async () => {
    script.rounds = [
      [say("The first half"), { type: "done", finishReason: "length" }],
      [say(" and the second.")],
    ];
    await run();
    expect(script.bodies).toHaveLength(2);
    expect(events.at(-1)).toEqual({ type: "done", summary: "The first half and the second." });
    // One assistant row for the whole answer, not one per request.
    expect(types().filter((t) => t === "assistant_start")).toHaveLength(1);
  });

  it("joins queued user messages at a round boundary", async () => {
    script.rounds = [[call("c1", "read_file", { path: "a.txt" })], [say("ok")]];
    const queue = [[], [{ role: "user" as const, content: "also b" }]];
    await run({ injectMessages: () => queue.shift() ?? [] });
    const second = script.bodies[1].messages;
    expect(second.at(-1)).toEqual({ role: "user", content: "also b" });
    expect(second.at(-2).role).toBe("tool");
  });

  it("counts a subagent's tokens against the parent", async () => {
    script.rounds = [
      [call("c1", "spawn_subagent", { task: "look around" })],
      // The subagent's own turn.
      [say("found things"), { type: "usage", promptTokens: 100, completionTokens: 20 }],
      [say("done")],
    ];
    await run();
    expect(events).toContainEqual({ type: "usage", promptTokens: 100, completionTokens: 20 });
    expect(events.find((e) => e.type === "tool_done")).toMatchObject({ result: "found things" });
  });

  it("stops on a stream error and keeps the history it had", async () => {
    script.rounds = [[{ type: "error", message: "rate limited", code: "rate_limited" }]];
    const history = await run();
    expect(events.at(-1)).toEqual({ type: "error", message: "rate limited", code: "rate_limited" });
    expect(types()).not.toContain("done");
    expect(history).toEqual([{ role: "user", content: "do it" }]);
  });

  it("reports Stop as a stop", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await run({ signal: ctrl.signal });
    expect(events.at(-1)).toMatchObject({ type: "error", code: "aborted" });
  });
});
