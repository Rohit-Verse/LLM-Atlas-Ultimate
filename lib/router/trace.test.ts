import { describe, expect, it } from "vitest";
import { beginTrace, trace, type TraceEvent } from "./trace";

const play = (model: string, evs: [number, TraceEvent][]) => evs.reduce((t, [ms, ev]) => trace(t, ev, ms), beginTrace(model));

describe("a request as it happens", () => {
  it("names the one that answered at once", () => {
    const t = play("a", [[50, { type: "meta" }], [900, { type: "reasoning", text: "hm" }], [1500, { type: "delta", text: "Hi" }], [1600, { type: "usage", completionTokens: 4 }], [1700, { type: "done" }]]);
    expect(t).toEqual({ who: "a", text: "Hi", tokens: 4, totalMs: 1700, lines: [{ model: "a", state: "answered", from: 0, to: 1500 }] });
  });
  it("does not take a thought for a word", () => {
    expect(play("a", [[500, { type: "reasoning", text: "hm" }]]).lines).toEqual([{ model: "a", state: "answered", from: 0, to: undefined }]);
  });
  it("shows who was silent, who failed and who answered in their place", () => {
    const t = play("a", [
      [10_000, { type: "asking", model: "b", because: "slow" }],
      [11_000, { type: "asking", model: "c", because: "failed" }],
      [13_000, { type: "meta", model: "c" }],
      [13_000, { type: "delta", text: "Hello" }],
    ]);
    expect(t.lines.map((l) => [l.model, l.state, l.to])).toEqual([["a", "quiet", 10_000], ["b", "failed", 11_000], ["c", "answered", 13_000]]);
  });
  it("gives the answer to the slow one when it speaks first after all", () => {
    const t = play("a", [[10_000, { type: "asking", model: "b", because: "slow" }], [10_500, { type: "delta", text: "Here" }]]);
    expect(t.lines.map((l) => l.state)).toEqual(["answered", "quiet"]);
  });
  it("puts a name to the best free model", () => {
    expect(play("auto-free", [[20, { type: "meta", model: "nemotron" }], [90, { type: "delta", text: "x" }]]).lines).toEqual([{ model: "nemotron", state: "answered", from: 0, to: 90 }]);
  });
  it("ends with what went wrong", () => {
    const t = play("a", [[300, { type: "error", message: "Busy" }]]);
    expect([t.error, t.lines[0].state, t.totalMs]).toEqual(["Busy", "failed", 300]);
  });
});
