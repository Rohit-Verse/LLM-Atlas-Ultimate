import { describe, expect, it } from "vitest";
import type { CatalogModel } from "@/lib/catalog";
import type { NewsArticle } from "@/lib/news/types";
import { homeModels, homeStories, leaders, named } from "./data";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const story = (id: string, sourceName: string, hoursAgo: number, image = true) =>
  ({ id, title: id, sourceName, baseScore: 50, publishedAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(), image: image ? { url: `https://x.test/${id}.png` } : undefined }) as unknown as NewsArticle;

describe("what the home page shows", () => {
  const model = (id: string, score: number | null, price: number, releaseDate: string) =>
    ({
      id,
      name: `${id} (free)`,
      license: "open",
      status: "ga",
      releaseDate,
      pricing: { inputPerM: price, outputPerM: price },
      benchmarks: score === null ? [] : [{ key: "aa-intelligence", score }],
      routes: [{ provider: "openrouter", model: id }],
    }) as unknown as CatalogModel;
  const models = homeModels([
    model("old", 40, 2, "2025-01-01"),
    model("best", 70, 10, "2026-03-01"),
    model("cheap", 40, 1, "2026-06-01"),
    model("new", 20, 1, "2026-12-01"),
    model("unrated", null, 1, "2026-12-02"),
    model("gratis", 30, 0, "2026-12-03"),
  ]);

  it("has only models with a score and a price, the best first", () => {
    expect(models.map((m) => m.id)).toEqual(["best", "cheap", "old", "new"]);
    expect(models[0]).toMatchObject({ name: "best (free)", price: 10, open: true });
  });

  it("names the best one first, and nobody twice", () => {
    expect(named(models, 3)).toEqual(["best", "new", "cheap"]);
    expect(named(models)).toHaveLength(4);
    expect(named([])).toEqual([]);
  });

  it("puts the best of each maker beside the others", () => {
    const from = (maker: string, ids: string[]) => ids.map((id) => ({ ...models[0], id, maker }));
    expect(leaders([...from("A", ["a1", "a2"]), ...from("B", ["b1"]), ...from("C", ["c1"]), ...from("D", ["d1"])]).map((m) => m.id)).toEqual(["a1", "b1", "c1"]);
  });

  it("takes the freshest stories with a picture, one from each publisher", () => {
    const all = [story("a1", "A", 1), story("a2", "A", 2), story("bare", "B", 1, false), story("c", "C", 5), story("d", "D", 90), story("e", "E", 3)];
    expect(homeStories(all, 3, NOW).map((s) => s.id)).toEqual(["a1", "e", "c"]);
  });
});
