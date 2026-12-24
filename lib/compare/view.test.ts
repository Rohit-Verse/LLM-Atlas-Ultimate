import { describe, expect, it } from "vitest";
import { emptyLane, emptyStages, type CompareRun, type LaneState } from "./types";
import { asMarkdown, awards, doing, isBusy } from "./view";

const lane = (id: string, over: Partial<LaneState> = {}): LaneState => ({ ...emptyLane({ id, modelId: id, band: 0, fit: "stuff", maxTokens: 100, budgetUsd: 1 }), ...over });
const run = (over: Partial<CompareRun> = {}): CompareRun => ({
  id: "r", createdAt: 0, updatedAt: 0, config: { question: "Why?", modelIds: ["a", "b"], depth: "quick" }, stages: emptyStages(), lanes: [lane("a"), lane("b")], ...over,
});

describe("what a comparison is doing", () => {
  it("counts the ones that can answer", () => {
    const r = run({ lanes: [lane("a", { status: "done", text: "x" }), lane("b", { status: "streaming" }), lane("c", { blocked: { code: "key_required", message: "" } })] });
    expect(doing(r)).toBe("1 of 2 have answered");
    expect(isBusy(r)).toBe(true);
  });
  it("is still at work while the answers are merged, and not after", () => {
    const lanes = [lane("a", { status: "done" })];
    const stages = { ...emptyStages(), synthesis: { status: "running" as const } };
    expect(isBusy(run({ lanes, stages }))).toBe(true);
    expect(doing(run({ lanes, stages }))).toBe("Putting the answers together");
    expect(isBusy(run({ lanes }))).toBe(false);
  });
  it("is still at work between two steps, as long as a tab is at it", () => {
    const r = run({ lanes: [lane("a", { status: "done", text: "x" })] });
    expect(isBusy(r, true)).toBe(true);
    expect(doing(r)).toBe("Putting the answers together");
  });
});

it("gives no prize where only one answered", () => {
  const verdict = { bestOverall: "a", fastestAcceptable: "a", reasons: {} };
  const both = [lane("a", { text: "x" }), lane("b", { text: "y" })];
  expect(awards(run({ verdict, lanes: both }), "a")).toBe("Highest score, fastest");
  expect(awards(run({ verdict, lanes: both }), "b")).toBe("");
  expect(awards(run({ verdict, lanes: [both[0], lane("b")] }), "a")).toBe("");
});

it("writes it all down with the models' names", () => {
  const text = asMarkdown(
    run({ lanes: [lane("a", { text: "Yes." }), lane("b")], synthesis: { answer: "Answer A is right.", agreements: [], divergences: [], caveats: [], labels: { "Answer A": "a" } } }),
    (id) => id.toUpperCase(),
  );
  expect(text).toBe("# Why?\n\n## The best of all\n\nA is right.\n\n## A\n\nYes.");
});
