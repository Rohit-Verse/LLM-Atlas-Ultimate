import { describe, expect, it } from "vitest";
import type { TraceEvent } from "@/lib/engine/types";
import { appendTrace, patchTraceEvent, type TraceInput } from "@/lib/engine/trace";
import { threadReader } from "./thread";

const build = (...events: TraceInput[]) => events.reduce<TraceEvent[]>((t, e) => appendTrace(t, e), []);
const user = (id: string, text: string): TraceInput => ({ kind: "user", id, text });
const says = (id: string, text: string, reasoning = "", streaming = false): TraceInput => ({ kind: "assistant", id, text, reasoning, streaming });
const tool = (id: string, name: string, args: object, extra: object = {}): TraceInput =>
  ({ kind: "tool", id, name, args: JSON.stringify(args), status: "done", ...extra }) as TraceInput;

describe("threadReader", () => {
  it("puts text and work in order, one group between two pieces of text", () => {
    const [turn] = threadReader()(
      build(
        user("u", "Add a test"),
        says("a1", "Let me look.", "I should read it first."),
        tool("t1", "read_file", { path: "a.js" }),
        tool("t2", "grep", { pattern: "x" }),
        says("a2", "Done."),
      ),
    );
    expect(turn.said).toBe("Add a test");
    expect(turn.items.map((i) => i.kind)).toEqual(["steps", "text", "steps", "text"]);
    const work = turn.items[2];
    expect(work.kind === "steps" && work.steps.map((s) => s.id)).toEqual(["t1", "t2"]);
  });

  it("leaves out calls that are shown another way, unless they failed", () => {
    const [turn] = threadReader()(
      build(user("u", "Go"), tool("t1", "todo_write", {}), tool("t2", "exit_plan_mode", {}), tool("t3", "todo_write", {}, { status: "error", result: "bad" })),
    );
    expect(turn.items).toHaveLength(1);
    expect(turn.items[0].kind === "steps" && turn.items[0].steps.map((s) => s.id)).toEqual(["t3"]);
  });

  it("shows checks as steps, a failing review and an error on their own", () => {
    const [turn] = threadReader()(
      build(
        user("u", "Go"),
        { kind: "verdict", id: "v", verdict: { check: "unit", command: "npm test", pass: false, evidence: "1 failed", durationMs: 10, ts: 0 } },
        { kind: "review", id: "r", outcome: "concerns", text: "The loop never ends.\nREVIEW: concerns", modelId: "m" },
        { kind: "system", id: "s", tone: "error", text: "Stopped." },
      ),
    );
    expect(turn.items.map((i) => i.kind)).toEqual(["steps", "review", "error"]);
    expect(turn.items[0].kind === "steps" && turn.items[0].steps[0]).toMatchObject({ kind: "note", tone: "bad", text: "npm test failed" });
    expect(turn.items[1]).toMatchObject({ text: "The loop never ends." });
  });

  it("keeps what did not change, so only the end of the last turn is drawn again", () => {
    const read = threadReader();
    const t1 = build(user("u1", "One"), tool("t1", "read_file", { path: "a.js" }), says("a1", "First."), user("u2", "Two"), tool("t2", "glob", {}), says("a2", "Sec", "", true));
    const before = read(t1);
    const after = read(patchTraceEvent(t1, "a2", (e) => ({ ...e, text: "Second" }) as TraceEvent));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[1].items[0]).toBe(before[1].items[0]);
    expect(after[1].items[1]).toMatchObject({ kind: "text", text: "Second" });
  });

  it("shows what a running command prints, and what a sub-agent did", () => {
    const [turn] = threadReader()(
      build(
        user("u", "Go"),
        tool("t1", "bash", { command: "npm i" }, { status: "running", display: "added 10 packages", startedAt: 5 }),
        tool("t2", "task", { description: "Look around" }, { steps: [{ name: "grep", args: "{}", display: "3 matches" }], startedAt: 5, endedAt: 25 }),
      ),
    );
    const group = turn.items[0];
    if (group.kind !== "steps") throw new Error("expected steps");
    expect(group.steps[0]).toMatchObject({ status: "running", output: "added 10 packages" });
    expect(group.steps[1]).toMatchObject({ ms: 20, children: [{ name: "grep", status: "done" }] });
  });

  it("starts a turn of its own for what happened before the first message", () => {
    const turns = threadReader()(build({ kind: "system", id: "s", tone: "info", text: "Brought over from Chat" }, user("u", "Go")));
    expect(turns.map((t) => t.said)).toEqual([null, "Go"]);
  });
});
