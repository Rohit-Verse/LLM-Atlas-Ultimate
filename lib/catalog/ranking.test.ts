import { beforeEach, describe, expect, it } from "vitest";
import { makeModel, makeSnapshot } from "./__fixtures__/snapshots";
import { bestModels, rankOf, ratedModels } from "./ranking";
import { installSnapshot, resetSnapshot } from "./snapshot";
import type { CatalogModel } from "./types";

const model = (id: string, score: number | null, price: number, over: Partial<CatalogModel> = {}) =>
  makeModel({
    id,
    benchmarks: score === null ? [] : [{ key: "aa-intelligence", score, source: "t", sourceUrl: "https://t", measuredAt: "2026-01-01" }],
    pricing: { inputPerM: price, outputPerM: price, effectiveFrom: "2026-01-01" },
    ...over,
  });
const ids = (list: CatalogModel[]) => list.map((m) => m.id);

beforeEach(() => {
  resetSnapshot();
  installSnapshot(
    makeSnapshot([
      model("cheap", 40, 0.1),
      model("dear", 40, 5),
      model("top", 70, 10, { license: "proprietary" }),
      model("nobody-rated", null, 0.01),
      model("retired", 90, 1, { status: "deprecated", routes: [] }),
      model("free", 20, 0, { routes: [{ provider: "nvidia", model: "x/free" }] }),
    ]),
  );
});

describe("the ranking", () => {
  it("goes by the independent score, and by price where that is the same", () => {
    expect(ids(ratedModels())).toEqual(["top", "cheap", "dear", "free"]);
  });

  it("leaves out what nobody rated and what is retired", () => {
    expect(ids(ratedModels())).not.toContain("nobody-rated");
    expect(ids(ratedModels())).not.toContain("retired");
  });

  it("keeps to a price, a licence and what is free here", () => {
    expect(ids(bestModels({ maxPrice: 1 }))).toEqual(["cheap", "free"]);
    expect(ids(bestModels({ license: "open" }))).toEqual(["cheap", "dear", "free"]);
    expect(ids(bestModels({ freeHere: true }, { configured: ["nvidia"] }))).toEqual(["free"]);
    // Not known which are free is not the same as all of them.
    expect(bestModels({ freeHere: true })).toEqual([]);
    expect(bestModels({}, null, 2)).toHaveLength(2);
  });

  it("says where one stands", () => {
    expect(rankOf(model("dear", 40, 5))).toEqual({ rank: 3, of: 4 });
    expect(rankOf(model("nobody-rated", null, 0))).toBeUndefined();
  });
});
