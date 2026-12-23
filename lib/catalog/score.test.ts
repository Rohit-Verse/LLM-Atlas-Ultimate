import { describe, expect, it } from "vitest";
import { makeModel } from "./__fixtures__/snapshots";
import { byStrength, modelScore, scoreLabel } from "./score";
import type { CatalogModel } from "./types";

const with_ = (id: string, scores: Record<string, number>, releaseDate = "2026-01-01"): CatalogModel =>
  makeModel({
    id,
    releaseDate,
    benchmarks: Object.entries(scores).map(([key, score]) => ({
      key,
      score,
      source: "test",
      sourceUrl: "https://example.com",
      measuredAt: "2026-01-01",
    })),
  });

describe("score", () => {
  it("is the independent index, and nothing else", () => {
    expect(modelScore(with_("a", { "aa-intelligence": 64.6, mmlu: 92 }))).toBe(65);
    expect(modelScore(with_("b", { mmlu: 92, humaneval: 97, arena: 1420 }))).toBeUndefined();
    expect(scoreLabel(with_("b", { mmlu: 92 }))).toBe("Not rated");
  });

  it("puts rated models first by score, then the rest by how new they are", () => {
    const list = [
      with_("old-unrated", { mmlu: 99 }, "2024-05-01"),
      with_("weak", { "aa-intelligence": 9 }, "2026-12-01"),
      with_("new-unrated", {}, "2026-12-20"),
      with_("strong", { "aa-intelligence": 65 }, "2025-01-01"),
    ];
    expect([...list].sort(byStrength).map((m) => m.id)).toEqual(["strong", "weak", "new-unrated", "old-unrated"]);
  });

  it("puts the newer of two equal scores first, and survives a bad date", () => {
    const list = [
      with_("older", { "aa-intelligence": 40 }, "2025-01-01"),
      with_("newer", { "aa-intelligence": 40 }, "2026-06-01"),
      with_("undated", {}, "soon"),
    ];
    expect([...list].sort(byStrength).map((m) => m.id)).toEqual(["newer", "older", "undated"]);
  });
});
