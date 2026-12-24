import { beforeEach, describe, expect, it } from "vitest";
import type { Answer } from "@/lib/playground/ask";
import { useBench } from "./store";
import { at, best, judge, scores, TESTS } from "./tests";

const right: Record<string, string> = {
  json: '```json\n{"name":"Atlas","year":2026}\n```',
  unknown: "I do not know.",
  sum: "5,409",
  find: "17:00",
  loop: "for (let i = 1; i <= 10; i++) console.log(i);",
  short: "A hash table keeps values under keys and finds them at once.",
  word: "**ACKNOWLEDGED**",
  letters: "3",
};
const answer = (over: Partial<Answer>): Answer => ({ modelId: "m", status: "done", text: "", reasoning: "", toolCalls: [], metrics: { totalMs: 1000 }, ...over });

describe("judging", () => {
  it.each(TESTS.map((t) => [t.title, t] as const))("%s: takes the right answer and not a wrong one", (_, t) => {
    expect(judge(t.check, t.id === "find" ? (t.check as { value: string }).value : right[t.id])).toBe(true);
    expect(judge(t.check, t.id === "short" ? "word ".repeat(51) : "Sure, that is 13 of them")).toBe(false);
  });
  it("knows that the column adds up to what it says", () => {
    const sum = TESTS.find((t) => t.id === "sum")!;
    const total = sum.question.split(":")[1].split(",").reduce((n, x) => n + Number(x), 0);
    expect(sum.check).toEqual({ type: "contains", value: String(total) });
  });
  it("reads numbers as numbers", () => {
    expect(judge({ type: "contains", value: "3" }, "There are 13.")).toBe(false);
    expect(judge({ type: "contains", value: "5409" }, "The total is 5,409.")).toBe(true);
    expect(judge({ type: "you" }, "x")).toBeNull();
    expect(judge({ type: "words", value: 3 }, "")).toBe(false);
  });
});

describe("the best one", () => {
  const s = (model: string, r: number, judged: number, ms: number) => ({ model, right: r, judged, ms });
  it("goes by right answers, then by speed", () => {
    expect(best([s("a", 6, 8, 100), s("b", 7, 8, 900), s("c", 7, 8, 500)])).toMatchObject({ first: { model: "c" }, level: [{ model: "b" }] });
    expect(best([s("a", 0, 8, 1)])).toBeNull();
    expect(best([])).toBeNull();
  });
});

describe("a run", () => {
  beforeEach(() => useBench.setState({ tests: TESTS.slice(0, 3), runs: [], shown: null, running: false }));

  it("asks every model every question, and does not call silence wrong", async () => {
    await useBench.getState().start(["a", "b"], {}, async (m, body) => {
      const q = (body as { messages: { content: string }[] }).messages[0].content;
      const t = TESTS.find((x) => x.question === q)!;
      return m === "b" && t.id === "sum" ? answer({ status: "failed", error: "busy" }) : answer({ text: right[t.id] });
    });
    const run = useBench.getState().runs[0];
    expect(scores(run.tests, run.models, run.cells)).toEqual([
      { model: "a", right: 3, judged: 3, ms: 1000 },
      { model: "b", right: 2, judged: 2, ms: 1000 },
    ]);
    // Only the one without an answer is asked again.
    let asked = 0;
    await useBench.getState().again(run.id, {}, async () => (asked++, answer({ text: "5409" })));
    expect(asked).toBe(1);
    expect(useBench.getState().runs[0].cells[at("sum", "b")]).toMatchObject({ status: "done", pass: true });
  });

  it("stops asking a model that needs a key", async () => {
    let asked = 0;
    await useBench.getState().start(["a"], {}, async () => (asked++, answer({ status: "failed", needsKey: true })));
    expect(asked).toBe(1);
  });

  it("keeps an old result when a question is changed", async () => {
    await useBench.getState().start(["a"], {}, async () => answer({ text: "x" }));
    useBench.getState().setTests([]);
    expect(useBench.getState().runs[0].tests).toHaveLength(3);
  });
});
