import { describe, expect, it } from "vitest";
import type { NewsArticle } from "@/lib/news/types";
import { asCard, pickCards, storyOf, type AnswerCard } from "./blocks";

const ranking = (maxPrice: number | null): AnswerCard => ({ kind: "ranking", maxPrice, license: null, freeHere: false });
const news: AnswerCard = { kind: "news", stories: [{ id: "s", title: "T", from: "F", url: "https://f.test", at: "2026-12-01" }] };
const cost: AnswerCard = { kind: "cost", ids: ["a"], perDay: 100, input: 900, output: 350, cached: 0 };
const pick = (...cards: AnswerCard[]) => pickCards(cards.map((card) => ({ card }))).map((c) => c.card);

describe("asCard", () => {
  it("reads back what was stored and nothing else", () => {
    expect(asCard(JSON.parse(JSON.stringify(cost)))).toEqual(cost);
    for (const v of [undefined, null, "ranking", {}, { kind: "ranking" }, { kind: "compare", ids: ["one"] }, { kind: "cost", ids: [], perDay: 1, input: 1, output: 1 }])
      expect(asCard(v)).toBeNull();
  });
});

describe("pickCards", () => {
  it("shows the last look of each kind", () => {
    expect(pick(ranking(1), ranking(5))).toEqual([ranking(5)]);
    expect(pick(ranking(1), news, ranking(5))).toEqual([news, ranking(5)]);
  });

  it("puts single models side by side, once each", () => {
    const m = (id: string): AnswerCard => ({ kind: "model", id });
    expect(pick(m("a"))).toEqual([m("a")]);
    expect(pick(m("a"), m("b"), m("a"))).toEqual([{ kind: "compare", ids: ["a", "b"] }]);
    expect(pick(m("a"), { kind: "compare", ids: ["b", "c"] })).toEqual([{ kind: "compare", ids: ["b", "c"] }]);
  });

  it("stops at three, and keeps what came with a card", () => {
    expect(pick(ranking(1), news, cost, { kind: "model", id: "a" })).toHaveLength(3);
    expect(pickCards([{ card: cost, from: "call" }])[0].from).toBe("call");
  });
});

it("keeps a story whole", () => {
  const a = { id: "1", title: "T", sourceName: "", host: "x.test", url: "https://x.test/1", publishedAt: "2026-12-01", image: { url: "https://x.test/i.png" } } as unknown as NewsArticle;
  expect(storyOf(a)).toEqual({ id: "1", title: "T", from: "x.test", url: "https://x.test/1", at: "2026-12-01", image: "https://x.test/i.png" });
});
