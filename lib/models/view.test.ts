import { describe, expect, it } from "vitest";
import type { CatalogModel } from "@/lib/catalog";
import { ANY, bestForPrice, bestSoFar, closeForLess, dated, fits, hiddenFilters, onMap, ordered } from "./view";

const model = (id: string, score: number | null, price: number, more: Partial<CatalogModel> = {}): CatalogModel => ({
  id,
  name: id,
  provider: "Maker",
  family: "f",
  license: "open",
  status: "ga",
  releaseDate: "2026-06-01",
  contextWindow: 128_000,
  maxOutput: 8_000,
  modalities: ["text"],
  capabilities: { toolUse: true, structuredOutput: true, reasoning: false, caching: false },
  pricing: { inputPerM: price, outputPerM: price, effectiveFrom: "2026-06-01" },
  benchmarks: score === null ? [] : [{ key: "aa-intelligence", score, source: "AA", sourceUrl: "", measuredAt: "2026-06-01" }],
  blurb: "",
  routes: [{ provider: "openrouter", model: `x/${id}` }],
  ...more,
});

const ids = (l: CatalogModel[]) => l.map((m) => m.id);

describe("which models fit", () => {
  it("asks for every word, in the name or the maker", () => {
    const m = model("Qwen4 Coder", 40, 1, { provider: "Alibaba" });
    expect(fits(m, { ...ANY, search: "coder alibaba" }, null)).toBe(true);
    expect(fits(m, { ...ANY, search: "coder meta" }, null)).toBe(false);
  });
  it("leaves out what is retired until it is asked for", () => {
    const m = model("old", 10, 1, { status: "deprecated" });
    expect(fits(m, ANY, null)).toBe(false);
    expect(fits(m, { ...ANY, retired: true }, null)).toBe(true);
  });
  it("calls a model free only where it can be reached for nothing", () => {
    const m = model("free one", 30, 1, { routes: [{ provider: "nvidia", model: "x" }] });
    const free = { ...ANY, access: "free" as const };
    expect(fits(m, free, { configured: ["nvidia"] })).toBe(true);
    expect(fits(m, free, { configured: [] })).toBe(false);
    expect(fits(m, { ...ANY, access: "byok" }, { configured: [] })).toBe(true);
  });
  it("does not put a price limit on what has no price yet", () => {
    expect(fits(model("soon", null, 0, { status: "upcoming" }), { ...ANY, maxPrice: 1 }, null)).toBe(false);
    expect(fits(model("cheap", null, 0.5), { ...ANY, maxPrice: 1 }, null)).toBe(true);
    expect(fits(model("dear", null, 2), { ...ANY, maxPrice: 1 }, null)).toBe(false);
  });
  it("counts only the conditions that are out of sight", () => {
    expect(hiddenFilters({ ...ANY, license: "open", access: "free", vision: true, maxPrice: 1 })).toBe(0);
    expect(hiddenFilters({ ...ANY, license: "proprietary", tools: true, makers: ["a", "b"] })).toBe(4);
  });
});

describe("the order", () => {
  const list = [model("a", 20, 3), model("b", null, 0.1), model("c", 60, 9), model("d", 40, 1)];
  it("puts the unrated last, whichever way round", () => {
    expect(ids(ordered(list, "intelligence"))).toEqual(["c", "d", "a", "b"]);
    expect(ids(ordered(list, "intelligence", "up"))).toEqual(["a", "d", "c", "b"]);
  });
  it("starts with the cheapest", () => expect(ids(ordered(list, "price"))).toEqual(["b", "d", "a", "c"]));
  it("leaves the list it was given alone", () => {
    ordered(list, "name");
    expect(ids(list)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("what is worth its price", () => {
  const list = [model("cheap", 20, 0.1), model("worse", 15, 0.5), model("mid", 40, 1), model("tie", 40, 2), model("top", 60, 9), model("unrated", null, 1), model("no price", 50, 0)];
  it("goes only up", () => expect(ids(bestForPrice(list))).toEqual(["cheap", "mid", "top"]));
  it("keeps what has no place on the map off it", () => expect(ids(onMap(list))).not.toContain("no price"));
  it("finds the nearly as good for less", () => {
    const top = model("best", 63, 10);
    expect(ids(closeForLess(top, [...list, top]))).toEqual(["top"]);
    expect(closeForLess(list[5], list)).toEqual([]);
  });
});

it("follows the record over time", () => {
  const list = [model("late", 50, 1, { releaseDate: "2026-09-01" }), model("first", 30, 1, { releaseDate: "2026-01-01" }), model("weaker", 20, 1, { releaseDate: "2026-05-01" })];
  expect(ids(bestSoFar(list))).toEqual(["first", "late"]);
});

it("reads a date, or says there is none", () => {
  expect(dated("2026-08-09")).toBe("9 Aug 2026");
  expect(dated("2026-08-09", "month")).toBe("Aug 2026");
  expect(dated("soon")).toBe("Not stated");
});
