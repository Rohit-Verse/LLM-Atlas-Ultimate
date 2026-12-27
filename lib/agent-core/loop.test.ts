import { describe, expect, it, vi } from "vitest";
import type { ToolDef } from "@/lib/router";
import {
  MAX_FALSE_STARTS,
  MAX_FINISH_BLOCKS,
  MAX_FREE_ROUNDS,
  NO_MORE_TOOLS_NOTE,
  runAgentLoop,
  TRUNCATED_CALL_NOTE,
  WRITE_NOW,
  type AgentLoopDeps,
  type LoopMessage,
  type WireEvent,
} from "./loop";
import type { AgentEvent, AgentToolResult } from "./types";

// What the core adds over the loop it grew out of. Everything it inherited is
// pinned by `loop-harness.test.ts`, which runs through this same function.

const DEFS: ToolDef[] = [
  { type: "function", function: { name: "read", parameters: {} } },
  { type: "function", function: { name: "write", parameters: {} } },
];
const NOTE: ToolDef = { type: "function", function: { name: "note", parameters: {} } };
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

describe("tools that rest", () => {
  const offered: string[][] = [];
  const run = (rounds: WireEvent[][], over: Partial<AgentLoopDeps> = {}) => {
    offered.length = 0;
    const s = scripted(rounds);
    return runAgentLoop(
      START,
      deps({
        stream: (m, defs) => {
          offered.push((defs ?? []).map((d) => d.function.name));
          return s.stream(m);
        },
        toolDefs: [...DEFS, NOTE],
        restsAfterUse: (n) => n === "note",
        ...over,
      }),
    );
  };

  it("are not offered right after a round made only of them", async () => {
    await run([[call("a", "note")], [call("b", "read")], [call("c", "note"), call("d", "read")], [{ type: "delta", text: "Done." }]]);
    expect(offered).toEqual([["read", "write", "note"], ["read", "write"], ["read", "write", "note"], ["read", "write", "note"]]);
  });

  it("do not count as all that was done beside a file in the text", async () => {
    await run([[{ type: "delta", text: "```html path=\"a.html\"\n<p>\n```\n" }, call("a", "note")], [{ type: "delta", text: "Done." }]]);
    expect(offered[1]).toEqual(["read", "write", "note"]);
  });

  describe("where the answer can be written without a tool", () => {
    const WORDS = { answersInWords: WRITE_NOW, loopGuard: { warnAt: 2, refuseAt: 2 } } as const;
    const say = (text: string): WireEvent => ({ type: "delta", text });

    it("make way for the answer when they are asked for again", async () => {
      const seen: LoopMessage[][] = [];
      const runTool = vi.fn(async () => ok("noted"));
      const r = await run([[call("a", "note")], [say("Now I'll write it."), call("b", "note")], [say("Here it is.")]], { ...WORDS, runTool, trimTranscript: (c) => (seen.push([...c]), c) });
      expect(offered).toEqual([["read", "write", "note"], ["read", "write"], []]);
      expect(runTool).toHaveBeenCalledTimes(1);
      // The false start is gone: from the screen, from the record and from what the model reads.
      expect(r.content).toBe("Here it is.");
      expect(r.parts.map((p) => (p.type === "tool" ? p.id : p.type === "text" ? p.text : p.type))).toEqual(["a", "Here it is."]);
      expect(r.toolCalls.map((c) => c.id)).toEqual(["a"]);
      expect(JSON.stringify(r.transcript)).not.toContain("Now I'll write it.");
      expect(r.stoppedBy).toBeUndefined();
    });

    it("does the same with a call that keeps giving the same answer", async () => {
      const s = scripted([[call("a", "read")], [call("b", "read")], [call("c", "read")], [say("Nothing more to find.")]]);
      const tools: number[] = [];
      const r = await runAgentLoop(START, deps({ ...WORDS, stream: (m, defs) => (tools.push(defs?.length ?? 0), s.stream(m)) }));
      expect(tools).toEqual([2, 2, 2, 0]);
      expect(s.seen[3].at(-1)).toEqual({ role: "user", content: WRITE_NOW });
      expect(r.content).toBe("Nothing more to find.");
      expect(r.toolCalls).toHaveLength(2);
    });

    it("still runs a call that does some work, and one beside a file in the text", async () => {
      const runTool = vi.fn(async (name: string) => ok(name));
      const file = say("```css path=\"a.css\"\nbody{}\n```\n");
      await run([[call("a", "note")], [call("b", "note")], [call("c", "write", '{"n":1}')], [file, call("d", "note")], [say("Done.")]], { ...WORDS, runTool });
      expect(offered[2]).toEqual([]);
      expect(runTool.mock.calls.map((c) => c[0])).toEqual(["note", "write", "note"]);
    });

    it("asks for the writing when a reply is empty, only announces it, or says it is there", async () => {
      const s = scripted([
        [call("a", "read")],
        [say("Building it now."), call("b", "write")],
        [{ type: "reasoning", text: "I will write it" }],
        [say("I'll write it now.")],
        [say("Here it is.")],
        [say("The thing itself.")],
      ]);
      const tools: boolean[] = [];
      const r = await runAgentLoop(
        START,
        deps({
          answersInWords: "Write it.",
          maxNudges: 2,
          shouldWrite: ({ content }) => /now/.test(content),
          beforeFinish: ({ content }) => (content === "Here it is." ? { write: true } : null),
          stream: (m, defs) => (tools.push(!!defs), s.stream(m)),
        }),
      );
      expect(tools).toEqual([true, true, false, false, false, false]);
      expect(s.seen.slice(2).map((m) => m.at(-1)?.content)).toEqual(Array(4).fill("Write it."));
      // Nothing of the false starts is left, neither for the person nor for the model.
      expect(s.seen[5]).toHaveLength(START.length + 3);
      expect(r).toMatchObject({ content: "The thing itself.", toolCalls: [{ id: "a" }] });
      expect(r.parts.filter((p) => p.type === "text")).toEqual([{ type: "text", text: "The thing itself." }]);
    });

    it("asks without tools when the host takes a silence for a file being written", async () => {
      const s = scripted([[say("One "), { type: "done", finishReason: "stalled" }], [say("There.")]]);
      const tools: boolean[] = [];
      const recover = vi.fn(async () => "write" as const);
      const r = await runAgentLoop(START, deps({ ...WORDS, recover, stream: (m, defs) => (tools.push(!!defs), s.stream(m)) }));
      expect(recover).toHaveBeenCalledTimes(0);
      expect(r.content).toContain("There.");

      const quiet = scripted([[{ type: "reasoning", text: "hm" }, { type: "done", finishReason: "stalled" }], [say("There.")]]);
      tools.length = 0;
      const q = await runAgentLoop(START, deps({ ...WORDS, recover, stream: (m, defs) => (tools.push(!!defs), quiet.stream(m)) }));
      expect(recover).toHaveBeenCalledTimes(1);
      expect(tools).toEqual([true, false]);
      expect(q).toMatchObject({ content: "There.", errored: false, stalled: false });
    });

    it("is not called stuck when it writes in the end", async () => {
      const r = await run([[call("a", "note")], ...Array.from({ length: MAX_FALSE_STARTS }, () => [call("x", "note")]), [say("```html\n<p>\n```")]], WORDS);
      expect(r.stoppedBy).toBeUndefined();
      expect(r.stopReason).toBeUndefined();
    });

    it("ends when it will not write", async () => {
      const again = [say("One moment."), call("x", "note")];
      const r = await run([[call("a", "note")], ...Array.from({ length: MAX_FALSE_STARTS }, () => again), [say("That is all I have.")]], WORDS);
      expect(r).toMatchObject({ content: "That is all I have.", stopReason: "loop", stoppedBy: expect.stringContaining("repeating") });
      expect(offered).toHaveLength(MAX_FALSE_STARTS + 2);
    });

    it("tells it that there are no more tools once the turn is over", async () => {
      const s = scripted([[call("a", "read")], [call("b", "read")], ...Array.from({ length: MAX_FALSE_STARTS }, (_, i) => [call(`r${i}`, "read")]), [say("Done.")]]);
      await runAgentLoop(START, deps({ ...WORDS, stream: s.stream }));
      expect(s.seen.at(-1)?.at(-1)).toEqual({ role: "user", content: NO_MORE_TOOLS_NOTE });
    });
  });

  it("are offered all the same when there is nothing else", async () => {
    await run([[call("a", "note")], [{ type: "delta", text: "Done." }]], { toolDefs: [NOTE] });
    expect(offered).toEqual([["note"], ["note"]]);
  });
});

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

describe("pictures from a tool", () => {
  it("follow all the results of the round, where a model can see them", async () => {
    const s = scripted([[call("c1", "read"), call("c2", "read")], [{ type: "delta", text: "A cat." }]]);
    await runAgentLoop(START, deps({ stream: s.stream, runTool: async (_, __, id) => ({ content: "see below", ...(id === "c1" && { images: [{ label: "Page 2", url: "data:image/jpeg;base64,AA" }] }) }) }));
    expect(s.seen[1].slice(2).map((m) => m.role)).toEqual(["assistant", "tool", "tool", "user"]);
    expect(s.seen[1].at(-1)?.content).toEqual([
      { type: "text", text: "[Page 2]" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AA" } },
    ]);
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

  it("explains arguments that are not JSON, and sends back a transcript every provider accepts", async () => {
    const s = scripted([[call("c1", "write", "not json")], [{ type: "delta", text: "ok" }]]);
    const runTool = vi.fn(async () => ok("r"));
    await runAgentLoop(START, deps({ stream: s.stream, runTool }));
    expect(runTool).not.toHaveBeenCalled();
    expect(s.seen[1].at(-1)?.content).toMatch(/not valid JSON/);
    expect(s.seen[1].at(-2)?.tool_calls?.[0].function.arguments).toBe("{}");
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
      deps({ stream: s.stream, toolDefs: [...DEFS, NOTE], maxRounds: 1, isFreeCall: (name) => name === "note" }),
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
      deps({ stream: s.stream, runTool, toolDefs: [NOTE], loopGuard: false, maxRounds: 1, isFreeCall: () => true }),
    );
    expect(r.hitRoundCap).toBe(true);
    expect(runTool).toHaveBeenCalledTimes(MAX_FREE_ROUNDS);
  });
});

describe("putting a call right", () => {
  const EDIT: ToolDef = {
    type: "function",
    function: {
      name: "edit_file",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" } },
        required: ["path", "old_string", "new_string"],
      },
    },
  };

  it("runs another product's spelling of a tool, and tells the model the right one", async () => {
    const s = scripted([
      [call("c1", "Edit", '{"file_path":"a.ts","old_str":"1","new_str":"2"}')],
      [{ type: "delta", text: "ok" }],
    ]);
    const runTool = vi.fn(async (_n: string, _a: string) => ok("Edited"));
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool, toolDefs: [EDIT] }));
    expect(runTool).toHaveBeenCalledWith("edit_file", '{"path":"a.ts","old_string":"1","new_string":"2"}', "c1");
    expect(s.seen[1].at(-1)?.content).toMatch(/^Edited\n\n\(Atlas corrected this call: .*"path", not "file_path"/);
    // The record holds the call that ran, so the model sees the right form.
    expect(s.seen[1].at(-2)?.tool_calls?.[0].function.name).toBe("edit_file");
    expect(r.parts[0]).toMatchObject({ type: "tool", name: "edit_file", status: "done" });
  });

  it("answers a tool that does not exist instead of ending the turn", async () => {
    const s = scripted([[call("c1", "teleport", "{}")], [{ type: "delta", text: "ok" }]]);
    const runTool = vi.fn(async () => ok("r"));
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool }));
    expect(runTool).not.toHaveBeenCalled();
    expect(r.toolCalls[0].result).toContain('no tool called "teleport"');
    expect(r.content).toBe("ok");
  });

  it("keeps results apart when a host reuses its call ids every request", async () => {
    const s = scripted([[call("call_0", "read")], [call("call_0", "read")], [{ type: "delta", text: "ok" }]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream }));
    const ids = r.toolCalls.map((c) => c.id);
    expect(new Set(ids).size).toBe(2);
    expect(s.seen[2].filter((m) => m.role === "tool").map((m) => m.tool_call_id)).toEqual(ids);
  });
});

describe("recovering from a failed request", () => {
  const failing = (failures: number, error: WireEvent[] | Error) => {
    const s = scripted([[call("c1", "read")], [{ type: "delta", text: "done" }]]);
    let n = 0;
    const stream = (m: LoopMessage[]) => {
      // The first request works, so there is a finished round to lose.
      if (n++ > 0 && failures-- > 0) {
        return (async function* () {
          if (error instanceof Error) throw error;
          yield* error;
        })();
      }
      return s.stream(m);
    };
    return { stream, seen: s.seen };
  };

  it("makes the request again and keeps the rounds already done", async () => {
    const f = failing(2, [
      { type: "reasoning", text: "half a thought" },
      { type: "delta", text: "half an ans" },
      { type: "error", message: "overloaded", code: "overloaded" },
    ]);
    const recover = vi.fn(async () => "retry" as const);
    const events: AgentEvent[] = [];
    const runTool = vi.fn(async () => ok("r"));
    const r = await runAgentLoop(START, deps({ stream: f.stream, runTool, recover }), (e) => events.push(e));
    expect(recover.mock.calls.map((c) => (c as unknown[])[1])).toEqual([1, 2]);
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ content: "done", errored: false, reasoning: "" });
    expect(r.parts.map((p) => p.type)).toEqual(["tool", "text"]);
    expect(events.filter((e) => e.type === "text_rewind")).toHaveLength(2);
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("recovers from a dropped connection too", async () => {
    const f = failing(1, new TypeError("network error"));
    const recover = vi.fn(async () => "retry" as const);
    const r = await runAgentLoop(START, deps({ stream: f.stream, recover }));
    expect(recover).toHaveBeenCalledWith(expect.objectContaining({ network: true }), 1, expect.any(Boolean));
    expect(r.content).toBe("done");
  });

  it("reports the error once the host gives up", async () => {
    const f = failing(9, [{ type: "error", message: "no", code: "provider_error" }]);
    const r = await runAgentLoop(START, deps({ stream: f.stream, recover: async (_f, n) => (n < 3 ? "retry" : "give_up") }));
    expect(r.errored).toBe(true);
  });

  it("drops a call the failed request had announced", async () => {
    const s = scripted([
      [
        { type: "tool_call_start", id: "x", index: 0, name: "write" },
        { type: "tool_call_delta", id: "x", argsDelta: '{"a' },
        { type: "error", message: "cut", code: "provider_error" },
      ],
      [{ type: "delta", text: "fine" }],
    ]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, recover: async () => "retry" }));
    expect(r.toolCalls).toEqual([]);
    expect(r.parts).toEqual([{ type: "text", text: "fine" }]);
  });

  it("asks a model that went quiet mid-answer for the rest", async () => {
    const s = scripted([
      [{ type: "delta", text: "The answer is " }, { type: "done", finishReason: "stalled" }],
      [{ type: "delta", text: "42." }],
    ]);
    const recover = vi.fn(async () => "retry" as const);
    const r = await runAgentLoop(START, deps({ stream: s.stream, recover }));
    expect(r).toMatchObject({ content: "The answer is 42.", stalled: false, continuations: 1 });
    expect(recover).not.toHaveBeenCalled();
  });

  it("uses whole calls that arrived before the provider went quiet", async () => {
    const s = scripted([
      [call("c1", "read", '{"p":1}'), { type: "done", finishReason: "stalled" }],
      [{ type: "delta", text: "ok" }],
    ]);
    const recover = vi.fn(async () => "retry" as const);
    const runTool = vi.fn(async () => ok("r"));
    const r = await runAgentLoop(START, deps({ stream: s.stream, recover, runTool }));
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
    expect(r.stalled).toBe(false);
  });
});

describe("a turn that ends before the work does", () => {
  it("asks again after an empty reply, without keeping the empty reply", async () => {
    const s = scripted([[call("c1", "read")], [], [{ type: "delta", text: "It works." }]]);
    const events: AgentEvent[] = [];
    const r = await runAgentLoop(START, deps({ stream: s.stream, maxNudges: 2 }), (e) => events.push(e));
    expect(r).toMatchObject({ content: "It works.", empty: false });
    expect(events).toContainEqual({ type: "nudge", kind: "empty" });
    expect(s.seen[2].at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("was empty") });
    expect(r.transcript.map((m) => m.role)).toEqual(["assistant", "tool"]);
  });

  it("reports an empty turn when asking again does not help", async () => {
    const s = scripted([[{ type: "reasoning", text: "hmm" }]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, maxNudges: 2 }));
    expect(s.seen).toHaveLength(3);
    expect(r).toMatchObject({ content: "", empty: true });
  });

  it("holds the model to a step it announced", async () => {
    const s = scripted([
      [{ type: "delta", text: "I'll now fix the bug." }],
      [call("c1", "write")],
      [{ type: "delta", text: "Fixed." }],
    ]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, maxNudges: 1 }));
    expect(r.toolCalls).toHaveLength(1);
    expect(r.content).toBe("Fixed.");
    // What it said is kept as preamble, in the order it happened.
    expect(r.parts.map((p) => p.type)).toEqual(["text", "tool", "text"]);
  });

  it("takes every reply as final unless asked to nudge", async () => {
    const s = scripted([[{ type: "delta", text: "Let me look at that." }]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream }));
    expect(s.seen).toHaveLength(1);
    expect(r.content).toBe("Let me look at that.");
  });

  it("lets the host refuse a finish, a bounded number of times", async () => {
    const s = scripted([[{ type: "delta", text: "All done." }]]);
    const beforeFinish = vi.fn(() => "Two checklist items are still open.");
    const r = await runAgentLoop(START, deps({ stream: s.stream, beforeFinish }));
    expect(beforeFinish).toHaveBeenCalledTimes(MAX_FINISH_BLOCKS);
    expect(s.seen[1].at(-1)?.content).toBe("Two checklist items are still open.");
    expect(r.content).toBe("All done.");
  });
});

describe("going in circles", () => {
  it("warns, refuses, then ends the run with a last chance to answer", async () => {
    const rounds: WireEvent[][] = Array.from({ length: 8 }, (_, i) => [call(`c${i}`, "read", '{"p":1}')]);
    const s = scripted([...rounds, [{ type: "delta", text: "I am stuck." }]]);
    const runTool = vi.fn(async () => ok("same"));
    const r = await runAgentLoop(START, deps({ stream: s.stream, runTool, maxRounds: 40 }));
    expect(runTool).toHaveBeenCalledTimes(5);
    expect(r.toolCalls[2].result).toContain("returned the same result 3 times");
    expect(r.toolCalls[5].result).toContain("Not run");
    expect(r).toMatchObject({ stopReason: "loop", content: "I am stuck." });
  });

  it("does not mind a repeated check while files are changing", async () => {
    const rounds: WireEvent[][] = Array.from({ length: 6 }, (_, i) => [
      call(`w${i}`, "write", `{"n":${i}}`),
      call(`t${i}`, "read", '{"p":1}'),
    ]);
    const s = scripted([...rounds, [{ type: "delta", text: "ok" }]]);
    const r = await runAgentLoop(START, deps({ stream: s.stream, maxRounds: 40, didChange: (n) => n === "write" }));
    expect(r.stopReason).toBeUndefined();
    expect(r.toolCalls.every((c) => c.result === "r")).toBe(true);
  });
});

describe("long runs", () => {
  it("replaces older rounds with a summary, and keeps the latest ones whole", async () => {
    const rounds: WireEvent[][] = Array.from({ length: 9 }, (_, i) => [call(`c${i}`, "read", `{"p":${i}}`)]);
    const s = scripted([...rounds, [{ type: "delta", text: "ok" }]]);
    const compact = vi.fn(async (_m: LoopMessage[]) => "Read files 0 to 3. Next: the tests.");
    const events: AgentEvent[] = [];
    const r = await runAgentLoop(
      START,
      deps({ stream: s.stream, maxRounds: 40, runTool: async () => ok("x".repeat(1_000)), compact, compactAtChars: 8_000 }),
      (e) => events.push(e),
    );
    expect(compact).toHaveBeenCalled();
    const request = s.seen.find((m) => m.some((x) => x.content === "Read files 0 to 3. Next: the tests."))!;
    expect(request.slice(0, 4).map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    // Nothing is left answering a call that was summarised away.
    const asked = new Set(request.flatMap((m) => m.tool_calls?.map((c) => c.id) ?? []));
    expect(request.filter((m) => m.role === "tool").every((m) => asked.has(m.tool_call_id!))).toBe(true);
    expect(events.some((e) => e.type === "compacted" && e.after < e.before)).toBe(true);
    expect(r.content).toBe("ok");
    expect(r.toolCalls).toHaveLength(9);
  });

  it("sends a round's thinking back with the calls it led to", async () => {
    const s = scripted([[{ type: "reasoning", text: "plan: read" }, call("c1", "read")], [{ type: "delta", text: "ok" }]]);
    await runAgentLoop(START, deps({ stream: s.stream }));
    expect(s.seen[1].at(-2)).toMatchObject({ role: "assistant", reasoning_content: "plan: read" });
  });

  it("returns signatures to the model that made them, and to no other", async () => {
    const rounds: WireEvent[][] = [
      [
        { type: "reasoning_details", details: [{ type: "reasoning.encrypted", data: "x" }] },
        { ...call("c1", "read"), extra_content: { google: { thought_signature: "s" } } } as WireEvent,
      ],
      [{ type: "error", message: "gone", code: "route_dead" }],
      [{ type: "delta", text: "ok" }],
    ];
    const s = scripted(rounds);
    await runAgentLoop(START, deps({ stream: s.stream, recover: async () => "new_model" }));
    const signed = s.seen[1].at(-2)!;
    expect(signed.reasoning_details).toHaveLength(1);
    expect(signed.tool_calls?.[0].extra_content).toEqual({ google: { thought_signature: "s" } });
    const other = s.seen[2].at(-2)!;
    expect(other.reasoning_details).toBeUndefined();
    expect(other.tool_calls?.[0]).not.toHaveProperty("extra_content");
  });
});
