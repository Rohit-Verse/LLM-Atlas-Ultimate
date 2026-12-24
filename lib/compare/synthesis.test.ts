import { describe, expect, it } from "vitest";
import { buildSynthesisPrompt, parseSynthesis, withNames } from "./synthesis";

const { mapping } = buildSynthesisPrompt({ task: "Why?", lanes: [{ id: "one", text: "Because." }, { id: "none", text: " " }, { id: "two", text: "So." }] });
const said = (o: object) => JSON.stringify({ agreements: [], divergences: [], caveats: [], answer: "Both.", ...o });

describe("who said what", () => {
  it("turns the labels back into the models that answered", () => {
    expect(mapping).toEqual({ "Answer A": "one", "Answer B": "two" });
    const s = parseSynthesis(said({ who_said_what: [{ point: "Costs less", said_by: ["Answer A", "B", "answer b"] }] }), "m", mapping);
    expect(s.points).toEqual([{ text: "Costs less", laneIds: ["one", "two"] }]);
  });
  it("drops a point nobody made, and does without points at all", () => {
    expect(parseSynthesis(said({ who_said_what: [{ point: "Invented", said_by: ["Answer F"] }, "nonsense"] }), "m", mapping).points).toEqual([]);
    expect(parseSynthesis(said({}), "m", mapping).points).toEqual([]);
  });
  it("drops the merged answer where a point belongs", () => {
    const long = { point: "word ".repeat(40), said_by: ["Answer A"] };
    expect(parseSynthesis(said({ who_said_what: [long] }), "m", mapping).points).toEqual([]);
  });
  it("keeps the points of a merge that was cut off in its answer", () => {
    const whole = JSON.stringify({ who_said_what: [{ point: "Fast", said_by: ["Answer B"] }], agreements: [], divergences: [], caveats: [], answer: "It is fast because" });
    const s = parseSynthesis(whole.slice(0, -8), "m", mapping);
    expect(s.truncated).toBe(true);
    expect(s.points).toEqual([{ text: "Fast", laneIds: ["two"] }]);
  });
});

it("says a model's name where the merge has only a label", () => {
  const name = (id: string) => ({ one: "Opus", two: "Kimi" })[id] ?? id;
  expect(withNames("Answer A says yes, while the answer B and Answer C differ.", mapping, name)).toBe("Opus says yes, while Kimi and Answer C differ.");
  expect(withNames("Answer A", undefined, name)).toBe("Answer A");
});
