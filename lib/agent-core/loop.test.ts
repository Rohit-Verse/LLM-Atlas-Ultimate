import { describe, expect, it, vi } from "vitest";
import type { ToolDef } from "@/lib/router";
import {
  MAX_FREE_ROUNDS,
  runAgentLoop,
  TRUNCATED_CALL_NOTE,
  type AgentLoopDeps,
  type LoopMessage,
  type WireEvent,
} from "./loop";
import type { AgentEvent, AgentToolResult } from "./types";

// What the core adds over the loop it grew out of. Everything it inherited is
// pinned by `lib/chat/tool-loop.test.ts`, which runs through this same function.

const DEFS: ToolDef[] = [
  { type: "function", function: { name: "read", parameters: {} } },
  { type: "function", function: { name: "write", parameters: {} } },
];
const START: LoopMessage[] = [
  { role: "system", content: "sys" },
  { role: "user", content: "go" },
];

function scripted(rounds: WireEvent[][]) {
  const seen: LoopMessage[][] = [];
  let i = 0;
  const stream = (messages: LoopMessage[]) => {
    seen.push(JSON.parse(JSON.stringify(messages)));
    const events = rounds[Math.min(i, rounds.length - 1)] ?? [];
    i++;
    return (async function* () {
      for (const e of events) yield e;
    })();
  };
  return { stream, seen };
}

const call = (id: string, name: string, args = "{}"): WireEvent => ({ type: "tool_call", id, name, arguments: args });
const ok = (content: string): AgentToolResult => ({ content });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function deps(over: Partial<AgentLoopDeps> & Pick<AgentLoopDeps, "stream">): AgentLoopDeps {
  return { runTool: async () => ok("r"), toolDefs: DEFS, ...over };
}

describe("ordered parts", () => {
  it("records thinking, preamble, tool and answer in the order they happened", async () => {
    const s = scripted([
      [
        { type: "reasoning", text: "hmm " },
        { type: "reasoning", text: "ok" },
        { type: "delta", text: "Let me look." },
        call("c1", "read", '{"p":1}'),
      ],
      [{ type: "delta", text: "It says " }, { type: "delta", text: "hello." }],
    ]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool: async () => ({ content: "hello", display: "1 file" }) }));

    expect(r.parts.map((p) => p.type)).toEqual(["thinking", "text", "tool", "text"]);
    expect(r.parts[0]).toMatchObject({ type: "thinking", text: "hmm ok", ms: expect.any(Number) });
    // The preamble the final answer discards is kept here.
    expect(r.parts[1]).toEqual({ type: "text", text: "Let me look." });
    expect(r.parts[2]).toMatchObject({
      type: "tool",
      id: "c1",
      name: "read",
      arguments: '{"p":1}',
      status: "done",
      result: "hello",
      display: "1 file",
      ms: expect.any(Number),
    });
    expect(r.parts[3]).toEqual({ type: "text", text: "It says hello." });
    // And `content` keeps its old meaning: the last round's text only.
    expect(r.content).toBe("It says hello.");
  });

  it("marks a failed tool as an error part", async () => {
    const s = scripted([[call("c1", "read")], [{ type: "delta", text: "x" }]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool: async () => ({ content: "boom", isError: true }) }));
    expect(r.parts[0]).toMatchObject({ type: "tool", status: "error", result: "boom" });
  });

  it("shows a call from its announcement, then adopts it when complete", async () => {
    const s = scripted([
      [
        { type: "tool_call_start", id: "c1", index: 0, name: "write" },
        { type: "tool_call_delta", id: "c1", argsDelta: '{"a":' },
        { type: "tool_call_delta", id: "c1", argsDelta: "1}" },
        call("c1", "write", '{"a":1}'),
      ],
      [{ type: "delta", text: "done" }],
    ]);
    const writing: string[] = [];
    const r = await runAgentLoop(START, deps({ stream: s.stream }), (ev) => {
      if (ev.type === "tool_writing") writing.push(ev.args);
    });
    expect(writing).toEqual(["", '{"a":', '{"a":1}']);
    // One part for the call, not one for the announcement and one for the call.
    expect(r.parts.filter((p) => p.type === "tool")).toHaveLength(1);
  });

  it("drops a call that was announced but never completed", async () => {
    const s = scripted([
      [{ type: "tool_call_start", id: "c1", index: 0, name: "write" }, { type: "delta", text: "never mind" }],
    ]);
    const r = await runAgentLoop(START, deps({ stream: s.stream }));
    expect(r.parts).toEqual([{ type: "text", text: "never mind" }]);
  });

  it("leaves no tool part for a call refused by the round cap", async () => {
    const s = scripted([[call("c1", "read")], [call("c2", "read")]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, maxRounds: 1 }));
    expect(r.hitRoundCap).toBe(true);
    expect(r.parts.filter((p) => p.type === "tool").map((p) => (p.type === "tool" ? p.id : ""))).toEqual(["c1"]);
  });

  it("returns the transcript it built, without the caller's messages or the final answer", async () => {
    const s = scripted([[{ type: "delta", text: "pre" }, call("c1", "read")], [{ type: "delta", text: "final" }]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool: async () => ok("R") }));
    expect(r.transcript).toEqual([
      {
        role: "assistant",
        content: "pre",
        tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "c1", content: "R" },
    ]);
  });
});

describe("parallel tools", () => {
  const three = [[call("a", "read"), call("b", "read"), call("c", "read")], [{ type: "delta", text: "done" } as WireEvent]];

  it("runs concurrency-safe calls together", async () => {
    const s = scripted(three);
    let live = 0;
    let peak = 0;
    const runTool = async () => {
      live++;
      peak = Math.max(peak, live);
      await sleep(15);
      live--;
      return ok("r");
    };
    await runAgentLoop(START, deps({ stream: s.stream, runTool, isConcurrencySafe: () => true }));
    expect(peak).toBe(3);
  });

  it("runs everything one at a time when nothing is marked safe", async () => {
    const s = scripted(three);
    let live = 0;
    let peak = 0;
    const runTool = async () => {
      live++;
      peak = Math.max(peak, live);
      await sleep(5);
      live--;
      return ok("r");
    };
    await runAgentLoop(START, deps({ stream: s.stream, runTool }));
    expect(peak).toBe(1);
  });

  it("sends results back in call order, whatever order they finished in", async () => {
    const s = scripted(three);
    const delay: Record<string, number> = { a: 30, b: 1, c: 15 };
    const runTool = async (_n: string, _a: string, id: string) => {
      await sleep(delay[id]);
      return ok(`result-${id}`);
    };
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool, isConcurrencySafe: () => true }));
    expect(r.transcript.filter((m) => m.role === "tool").map((m) => m.content)).toEqual([
      "result-a",
      "result-b",
      "result-c",
    ]);
  });

  it("never lets an unsafe call overlap a safe batch", async () => {
    const s = scripted([
      [call("r1", "read"), call("r2", "read"), call("w", "write"), call("r3", "read")],
      [{ type: "delta", text: "done" }],
    ]);
    const order: string[] = [];
    const runTool = async (name: string, _a: string, id: string) => {
      order.push(`start:${id}`);
      await sleep(name === "write" ? 1 : 10);
      order.push(`end:${id}`);
      return ok("r");
    };
    await runAgentLoop(START, deps({ stream: s.stream, runTool, isConcurrencySafe: (n) => n === "read" }));
    const at = (x: string) => order.indexOf(x);
    // Both reads of the first batch are over before the write starts…
    expect(at("start:w")).toBeGreaterThan(at("end:r1"));
    expect(at("start:w")).toBeGreaterThan(at("end:r2"));
    // …and the write is over before the next read starts.
    expect(at("start:r3")).toBeGreaterThan(at("end:w"));
  });

  it("respects maxParallel", async () => {
    const s = scripted(three);
    let live = 0;
    let peak = 0;
    const runTool = async () => {
      live++;
      peak = Math.max(peak, live);
      await sleep(10);
      live--;
      return ok("r");
    };
    await runAgentLoop(START, deps({ stream: s.stream, runTool, isConcurrencySafe: () => true, maxParallel: 2 }));
    expect(peak).toBe(2);
  });
});

describe("steering", () => {
  it("joins queued messages after the round's results, never between a call and its result", async () => {
    const s = scripted([[call("c1", "read"), call("c2", "read")], [{ type: "delta", text: "ok" }]]);
    const queue: LoopMessage[] = [{ role: "user", content: "also check b" }];
    const events: AgentEvent[] = [];
    await runAgentLoop(
      START,
      deps({ stream: s.stream, drainSteering: () => queue.splice(0) }),
      (e) => events.push(e),
    );
    expect(s.seen[1].slice(2).map((m) => m.role)).toEqual(["assistant", "tool", "tool", "user"]);
    expect(s.seen[1].at(-1)).toEqual({ role: "user", content: "also check b" });
    expect(events).toContainEqual({ type: "steering", messages: 1 });
  });

  it("does not poll on a turn that never runs a tool", async () => {
    const s = scripted([[{ type: "delta", text: "hi" }]]);
    const drainSteering = vi.fn(() => []);
    await runAgentLoop(START, deps({ stream: s.stream, drainSteering }));
    expect(drainSteering).not.toHaveBeenCalled();
  });
});

describe("a call cut off by the output limit", () => {
  it("is answered with an error instead of being run on half its arguments", async () => {
    const s = scripted([
      [call("c1", "write", '{"path":"a.ts","content":"const x = '), { type: "done", finishReason: "length" }],
      [{ type: "delta", text: "retrying" }],
    ]);
    const runTool = vi.fn(async () => ok("wrote"));
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool }));
    expect(runTool).not.toHaveBeenCalled();
    expect(r.transcript.find((m) => m.role === "tool")?.content).toBe(TRUNCATED_CALL_NOTE);
    expect(r.parts[0]).toMatchObject({ type: "tool", status: "error" });
  });

  it("still runs the complete calls that came before it in the same reply", async () => {
    const s = scripted([
      [call("c1", "read", '{"p":1}'), call("c2", "write", '{"path":'), { type: "done", finishReason: "length" }],
      [{ type: "delta", text: "ok" }],
    ]);
    const ran: string[] = [];
    const runTool = async (_n: string, _a: string, id: string) => {
      ran.push(id);
      return ok("r");
    };
    await runAgentLoop(START, deps({ stream: s.stream, runTool }));
    expect(ran).toEqual(["c1"]);
  });

  it("does not second-guess arguments on a reply that finished normally", async () => {
    const s = scripted([[call("c1", "write", "not json")], [{ type: "delta", text: "ok" }]]);
    const runTool = vi.fn(async () => ok("r"));
    await runAgentLoop(START, deps({ stream: s.stream, runTool }));
    // The tool's own validation owns this case, and can explain it better.
    expect(runTool).toHaveBeenCalledTimes(1);
  });
});

describe("abort", () => {
  it("stops before the next tool once the signal fires", async () => {
    const s = scripted([[call("c1", "write"), call("c2", "write")], [{ type: "delta", text: "x" }]]);
    const ctrl = new AbortController();
    const runTool = vi.fn(async () => {
      ctrl.abort();
      return ok("r");
    });
    await expect(runAgentLoop(START, deps({ stream: s.stream, runTool, signal: ctrl.signal }))).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(runTool).toHaveBeenCalledTimes(1);
  });
});

describe("events", () => {
  it("brackets each model request and each tool run", async () => {
    const s = scripted([[call("c1", "read")], [{ type: "delta", text: "x" }]]);
    const types: string[] = [];
    await runAgentLoop(START, deps({ stream: s.stream }), (e) => types.push(e.type));
    expect(types).toEqual([
      "context",
      "round_start",
      "tool_call",
      "model_done",
      "tool_start",
      "tool_result",
      "round_end",
      "text_reset",
      "context",
      "round_start",
      "text",
      "model_done",
    ]);
  });
});

describe("free rounds", () => {
  it("does not charge a checklist-only round against the cap", async () => {
    const s = scripted([
      [call("t1", "note")],
      [call("t2", "note")],
      [call("c1", "read")],
      [{ type: "delta", text: "done" }],
    ]);
    const r = await runAgentLoop(
      START,
      deps({ stream: s.stream, maxRounds: 1, isFreeCall: (name) => name === "note" }),
    );
    expect(r.hitRoundCap).toBe(false);
    expect(r.content).toBe("done");
    expect(r.toolCalls.map((c) => c.id)).toEqual(["t1", "t2", "c1"]);
  });

  it("still caps a run that does nothing but bookkeeping", async () => {
    const s = scripted([[call("t", "note")]]);
    const runTool = vi.fn(async () => ok("saved"));
    const r = await runAgentLoop(
      START,
      deps({ stream: s.stream, runTool, maxRounds: 1, isFreeCall: () => true }),
    );
    expect(r.hitRoundCap).toBe(true);
    expect(runTool).toHaveBeenCalledTimes(MAX_FREE_ROUNDS);
  });
});
