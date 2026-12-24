import { describe, expect, it } from "vitest";
import { modelScore, type CatalogModel } from "@/lib/catalog";
import { DEFAULT_WORKLOAD } from "./engine";
import { asCsv, cheaperThan, monthly, rounded, startWith } from "./view";

const model = (name: string, score: number, price: number): CatalogModel => ({
  id: name,
  name,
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
  benchmarks: [{ key: "aa-intelligence", score, source: "AA", sourceUrl: "", measuredAt: "2026-06-01" }],
  blurb: "",
  routes: [{ provider: "openrouter", model: name }],
});
// Better and dearer step by step, and one that costs too much for what it can do.
const models = [...Array.from({ length: 25 }, (_, i) => model(`m${i}`, 30 + i, 0.1 * 1.3 ** i)), model("dear", 50, 90)];
const w = DEFAULT_WORKLOAD;

describe("the Cost page", () => {
  it("starts with a dozen rated models at most, each once", () => {
    const first = startWith(models);
    expect(first.length).toBeGreaterThan(3);
    expect(first.length).toBeLessThanOrEqual(12);
    expect(new Set(first).size).toBe(first.length);
    expect(first.every((m) => modelScore(m) !== undefined)).toBe(true);
  });

  it("has something to show before anything is rated", () => {
    const bare = models.map((m) => ({ ...m, benchmarks: [] }));
    expect(startWith(bare)).toHaveLength(12);
    expect(startWith([])).toEqual([]);
  });

  it("names something close that costs clearly less", () => {
    const dearest = [...startWith(models)].sort((a, b) => monthly(b, w) - monthly(a, w))[0];
    const less = cheaperThan(dearest, models, w);
    expect(less).toBeDefined();
    expect(monthly(less!, w)).toBeLessThan(monthly(dearest, w) * 0.7);
    expect(modelScore(less!)!).toBeGreaterThanOrEqual(modelScore(dearest)! - 12);
  });

  it("rounds to two figures", () => {
    expect([rounded(1234), rounded(98.6), rounded(7)]).toEqual([1200, 99, 7]);
  });

  it("keeps a comma in a name inside its cell", () => {
    expect(asCsv([{ ...models[0], name: 'One, "two"' }], w).split("\n")[1]).toMatch(/^"One, ""two""",/);
  });
});
