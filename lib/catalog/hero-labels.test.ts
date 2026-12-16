import { describe, expect, it } from "vitest";
import { brandDepth, heroLabels, heroName } from "./hero-labels";
import type { CatalogModel } from "./types";

const NOW = Date.parse("2026-12-16T12:00:00Z");

let seq = 0;
function model(p: Partial<CatalogModel> & { name: string; provider: string; releaseDate: string }): CatalogModel {
  seq += 1;
  return {
    id: `m-${seq}`,
    family: p.name,
    license: "proprietary",
    status: "ga",
    contextWindow: 128_000,
    maxOutput: 8_000,
    modalities: ["text"],
    capabilities: { toolUse: true, structuredOutput: true, reasoning: false, caching: false },
    pricing: { inputPerM: 1, outputPerM: 2, effectiveFrom: "2026-01-01" },
    benchmarks: [],
    blurb: "",
    routes: [],
    ...p,
  } as CatalogModel;
}

/** A brand with `n` older models, so it counts as established. */
function filler(provider: string, n: number, year = "2025"): CatalogModel[] {
  return Array.from({ length: n }, (_, i) =>
    model({ name: `${provider} Old ${i}`, provider, releaseDate: `${year}-0${(i % 8) + 1}-01` }),
  );
}

describe("heroName", () => {
  it("drops variant markers and snapshot date stamps", () => {
    expect(heroName("GPT-6.3 Astra (batch)")).toBe("GPT-6.3 Astra");
    expect(heroName("Qwen4 35B A3B (TEE)")).toBe("Qwen4 35B A3B");
    expect(heroName("DeepSeek V4.1 Flash 1214")).toBe("DeepSeek V4.1 Flash");
    expect(heroName("Qwen3 Coder 30B Instruct 2507 (free)")).toBe("Qwen3 Coder 30B Instruct");
    expect(heroName("Claude Opus 4.8")).toBe("Claude Opus 4.8");
    expect(heroName("Kimi Pro Latest")).toBe("Kimi Pro");
  });

  it("keeps version numbers that are part of the name", () => {
    expect(heroName("Llama 3.1 405B")).toBe("Llama 3.1 405B");
    expect(heroName("GLM-5.1")).toBe("GLM-5.1");
  });
});

describe("heroLabels", () => {
  it("leads with the newest model of each established brand, newest brand first", () => {
    const models = [
      ...filler("OpenAI", 8),
      ...filler("DeepSeek", 8),
      ...filler("Alibaba", 8),
      model({ name: "GPT-6.3 Astra", provider: "OpenAI", releaseDate: "2026-12-11" }),
      model({ name: "GPT-6.2", provider: "OpenAI", releaseDate: "2026-11-01" }),
      model({ name: "DeepSeek V4.1 Flash 1214", provider: "DeepSeek", releaseDate: "2026-12-14" }),
      model({ name: "Qwen4 35B A3B", provider: "Alibaba", releaseDate: "2026-12-04" }),
    ];
    expect(heroLabels(models, { now: NOW, count: 3 })).toEqual([
      "DeepSeek V4.1 Flash",
      "GPT-6.3 Astra",
      "Qwen4 35B A3B",
    ]);
  });

  it("does not let one-model vendors lead, but lets them fill", () => {
    const models = [
      ...filler("OpenAI", 8),
      model({ name: "GPT-6.3 Astra", provider: "OpenAI", releaseDate: "2026-12-11" }),
      model({ name: "Juice 1", provider: "Juice", releaseDate: "2026-12-15" }),
    ];
    const labels = heroLabels(models, { now: NOW, count: 2 });
    expect(labels).toEqual(["GPT-6.3 Astra", "Juice 1"]);
  });

  it("collapses variants of the same model into one label", () => {
    const models = [
      ...filler("OpenAI", 8),
      model({ name: "GPT-6.3 Astra", provider: "OpenAI", releaseDate: "2026-12-11" }),
      model({ name: "GPT-6.3 Astra (batch)", provider: "OpenAI", releaseDate: "2026-12-11" }),
    ];
    const labels = heroLabels(models, { now: NOW });
    expect(labels.filter((l) => l === "GPT-6.3 Astra")).toHaveLength(1);
  });

  it("skips retired, unreleased, future-dated and image-only models", () => {
    const models = [
      ...filler("Google", 8),
      model({ name: "Gemini Retired", provider: "Google", releaseDate: "2026-12-12", status: "deprecated" }),
      model({ name: "Gemini Soon", provider: "Google", releaseDate: "2026-12-13", status: "upcoming" }),
      model({ name: "Gemini Future", provider: "Google", releaseDate: "2027-02-01" }),
      model({ name: "Nano Banana 3", provider: "Google", releaseDate: "2026-12-14", outputModalities: ["image"] }),
      model({ name: "Gemini 3.5 Pro", provider: "Google", releaseDate: "2026-12-01" }),
    ];
    expect(heroLabels(models, { now: NOW, count: 1 })).toEqual(["Gemini 3.5 Pro"]);
  });

  it("keeps a model that draws as well as writes", () => {
    const models = [
      ...filler("Google", 8),
      model({ name: "Gemini Image", provider: "Google", releaseDate: "2026-12-14", outputModalities: ["text", "image"] }),
    ];
    expect(heroLabels(models, { now: NOW, count: 1 })).toEqual(["Gemini Image"]);
  });

  it("is deterministic when release dates tie", () => {
    const models = [
      ...filler("A Lab", 8),
      ...filler("B Lab", 8),
      model({ name: "Zeta", provider: "B Lab", releaseDate: "2026-12-10" }),
      model({ name: "Alpha", provider: "A Lab", releaseDate: "2026-12-10" }),
    ];
    const first = heroLabels(models, { now: NOW, count: 2 });
    expect(first).toEqual(["Alpha", "Zeta"]);
    expect(heroLabels([...models].reverse(), { now: NOW, count: 2 })).toEqual(first);
  });

  it("falls back to curated trending models when the catalog is thin", () => {
    const models = [
      model({ name: "Only One", provider: "Solo", releaseDate: "2027-06-01" }),
      model({ name: "Claude Opus 4.8", provider: "Anthropic", releaseDate: "2027-05-05", trending: true }),
    ];
    // Both are future-dated relative to NOW, so only the trending fallback applies.
    expect(heroLabels(models, { now: NOW, count: 3 })).toEqual(["Claude Opus 4.8"]);
  });

  it("never returns more than `count`", () => {
    const models = filler("Big Lab", 30, "2026");
    expect(heroLabels(models, { now: NOW, count: 10 })).toHaveLength(10);
  });
});

describe("brandDepth", () => {
  it("counts selectable models and open weights per brand, deepest first", () => {
    const models = [
      model({ name: "a", provider: "Meta", releaseDate: "2025-01-01", license: "open" }),
      model({ name: "b", provider: "Meta", releaseDate: "2025-01-01", license: "open" }),
      model({ name: "c", provider: "OpenAI", releaseDate: "2025-01-01" }),
      model({ name: "d", provider: "OpenAI", releaseDate: "2025-01-01", license: "open" }),
      model({ name: "e", provider: "OpenAI", releaseDate: "2025-01-01", status: "deprecated" }),
      model({ name: "f", provider: "Anthropic", releaseDate: "2025-01-01" }),
      model({ name: "g", provider: "Cohere", releaseDate: "2025-01-01" }),
    ];
    expect(brandDepth(models)).toEqual([
      { name: "Meta", models: 2, open: 2 },
      { name: "OpenAI", models: 2, open: 1 },
      { name: "Anthropic", models: 1, open: 0 },
      { name: "Cohere", models: 1, open: 0 },
    ]);
  });
});
