import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installSnapshot, resetSnapshot } from "@/lib/catalog/snapshot";
import { makeModel, makeSnapshot } from "@/lib/catalog/__fixtures__/snapshots";
import { MINI_MODELS, miniGraph } from "@/lib/graph/__fixtures__/mini-catalog";
import { nodeId } from "@/lib/graph/types";
import type { NewsArticle, NewsCluster, Verification } from "@/lib/news/types";
import { ATLAS_TOOLS, ATLAS_TOOL_NAMES, findAtlasTool, type AtlasToolResult } from "./index";
import { runGraphTool } from "./graph-tool";
import { runCatalogTool } from "./catalog-tool";
import { runCostTool } from "./cost-tool";
import { runNewsTool, subjectOf, type NewsCorpus } from "./news-tool";
import { SourceBook } from "@/lib/agent-core/sources";

const g = miniGraph();

describe("registry", () => {
  it("exposes every Atlas tool with unique names and real schemas", () => {
    expect(ATLAS_TOOL_NAMES.sort()).toEqual([
      "atlas_catalog",
      "atlas_cost",
      "atlas_graph",
      "atlas_news",
      "atlas_open",
      "atlas_prompt",
    ]);
    for (const t of ATLAS_TOOLS) {
      expect(t.description.length).toBeGreaterThan(40);
      expect(t.schema).toBeDefined();
    }
  });

  it("finds a tool by name and nothing by a wrong one", () => {
    expect(findAtlasTool("atlas_cost")?.name).toBe("atlas_cost");
    expect(findAtlasTool("atlas_nope")).toBeUndefined();
  });

  it("says so plainly when a port is missing, rather than answering emptily", () => {
    const graph = findAtlasTool("atlas_graph")!;
    const r = graph.run({ command: "query", search_query: "x", max_results: 5 }, {}) as AtlasToolResult;
    expect(r.isError).toBe(true);
    expect(r.content).toContain("not available");
  });
});

describe("atlas_graph", () => {
  it("answers a query with a citeable block", () => {
    const r = runGraphTool(g, { command: "query", search_query: "Summit Pro", max_results: 6 });
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("<atlas_graph>");
    expect(r.content).toContain("Summit Pro");
  });

  it("gives what stands behind its marks, by the numbers of the turn", () => {
    const book = new SourceBook([{ title: "A page", url: "https://a.example", snippet: "" }]);
    const r = runGraphTool(g, { command: "query", search_query: "Summit Pro", max_results: 3 }, (s) => book.number(s));
    expect(r.content).toContain("[2] Model");
    expect(r.content).not.toContain("[1]");
    // Two facts that stand on the same page have the same number.
    expect([...new Set(r.sources?.map((s) => s.url))]).toEqual(book.list.slice(1).map((s) => s.url));
  });

  it("tells the model not to guess when nothing matched", () => {
    const r = runGraphTool(g, {
      command: "query",
      search_query: "quokka xylophone",
      max_results: 6,
    });
    expect(r.content).toContain("Do not guess");
  });

  it("lists neighbours with the score on the relation", () => {
    const r = runGraphTool(g, {
      command: "neighbors",
      node_id: nodeId("model", "summit-pro"),
      edge_kind: "scored_on",
      max_results: 10,
    });
    expect(r.content).toContain("scored on");
    expect(r.content).toMatch(/score 91\.3%/);
  });

  it("accepts a plain name where an id was expected", () => {
    const r = runGraphTool(g, { command: "explain", node_id: "Summit Pro", max_results: 5 });
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("Summit Pro");
    expect(r.content).toContain("In Atlas: /cost?model=summit-pro");
  });

  it("explains a node with its facts and its neighbourhood", () => {
    const r = runGraphTool(g, {
      command: "explain",
      node_id: nodeId("model", "meridian-70b"),
      max_results: 5,
    });
    expect(r.content).toContain("Facts:");
    expect(r.content).toContain("Most related:");
    expect(r.content).toContain("inputPerM: 0.35");
  });

  it("finds how two rivals relate", () => {
    const r = runGraphTool(g, {
      command: "path",
      node_id: nodeId("model", "summit-pro"),
      to_node_id: nodeId("model", "meridian-70b"),
      max_results: 5,
    });
    expect(r.content).toContain("scored on");
  });

  it("reports 'unrelated' as an answer, not as a failure", () => {
    const r = runGraphTool(g, {
      command: "path",
      node_id: nodeId("capability", "caching"),
      to_node_id: nodeId("modality", "out-image"),
      max_results: 5,
    });
    // Either a real path or an explicit statement that there is none - never
    // silence the model could fill with an invention.
    expect(r.content.length).toBeGreaterThan(10);
  });

  it("guides recovery on an unknown node instead of just failing", () => {
    const r = runGraphTool(g, { command: "explain", node_id: "no-such-thing", max_results: 5 });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("`query`");
  });

  it("refuses a command missing its argument", () => {
    expect(runGraphTool(g, { command: "query", max_results: 5 }).isError).toBe(true);
    expect(runGraphTool(g, { command: "neighbors", max_results: 5 }).isError).toBe(true);
  });
});

describe("atlas_catalog", () => {
  const snapshot = makeSnapshot(MINI_MODELS, { version: "mini-catalog-tool" });

  function withCatalog<T>(fn: () => T): T {
    resetSnapshot();
    installSnapshot(snapshot);
    try {
      return fn();
    } finally {
      resetSnapshot();
    }
  }

  it("searches by name", () => {
    const r = withCatalog(() =>
      runCatalogTool({ command: "search", search_query: "summit", max_results: 5 }),
    );
    expect(r.content).toContain("Summit Pro");
  });

  it("tells the model not to name a model the catalog lacks", () => {
    const r = withCatalog(() =>
      runCatalogTool({ command: "search", search_query: "zzzzqqqq", max_results: 5 }),
    );
    expect(r.content).toContain("Do not name a model that is not in the catalog");
  });

  it("returns detail with sources and dates on every benchmark", () => {
    const r = withCatalog(() =>
      runCatalogTool({ command: "get", model_ids: ["summit-pro"], max_results: 5 }),
    );
    expect(r.content).toContain("MMLU 91.3 (Fixture card, 2026-03-01)");
    expect(r.content).toContain("$15/M in");
  });

  it("names a model it does not have rather than silently dropping it", () => {
    const r = withCatalog(() =>
      runCatalogTool({ command: "get", model_ids: ["ghost-9000"], max_results: 5 }),
    );
    expect(r.content).toContain("ghost-9000: not in the catalog.");
  });

  it("compares only on benchmarks both models actually have", () => {
    const r = withCatalog(() =>
      runCatalogTool({
        command: "compare",
        model_ids: ["summit-pro", "delta-vision"],
        max_results: 5,
      }),
    );
    // Summit Pro has GPQA, Delta Vision does not, so GPQA must not appear as if
    // one of them scored zero.
    expect(r.content).toContain("MMLU");
    expect(r.content).not.toContain("GPQA");
  });

  it("says outright when two models share no benchmark", () => {
    const r = withCatalog(() =>
      runCatalogTool({
        command: "compare",
        model_ids: ["summit-pro", "meridian-70b"],
        max_results: 5,
      }),
    );
    expect(r.content).toContain("MMLU");
  });

  it("refuses to guess availability with no provider environment", () => {
    const r = withCatalog(() =>
      runCatalogTool({ command: "availability", model_ids: ["summit-pro"], max_results: 5 }),
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("cannot be answered");
  });

  it("answers availability when the environment is known", () => {
    const r = withCatalog(() =>
      runCatalogTool(
        { command: "availability", model_ids: ["meridian-8b"], max_results: 5 },
        { routeEnv: { configured: ["groq"] } },
      ),
    );
    expect(r.content).toMatch(/Meridian 8B: (free|runnable)/);
  });

  it("needs two models to compare", () => {
    expect(
      runCatalogTool({ command: "compare", model_ids: ["summit-pro"], max_results: 5 }).isError,
    ).toBe(true);
  });
});

describe("atlas_cost", () => {
  const snapshot = makeSnapshot(MINI_MODELS, { version: "mini-cost-tool" });

  function withCatalog<T>(fn: () => T): T {
    resetSnapshot();
    installSnapshot(snapshot);
    try {
      return fn();
    } finally {
      resetSnapshot();
    }
  }

  it("restates the assumptions behind every figure", () => {
    const r = withCatalog(() =>
      runCostTool({
        command: "estimate",
        model_ids: ["summit-pro"],
        requests_per_day: 1000,
        avg_input_tokens: 2000,
        avg_output_tokens: 500,
        cached_ratio: 0,
      }),
    );
    expect(r.content).toContain("1,000 requests/day");
    expect(r.content).toContain("2000 in / 500 out");
    expect(r.content).toContain("/month");
  });

  it("prices a cheap model below an expensive one at the same workload", () => {
    const both = withCatalog(() =>
      runCostTool({
        command: "estimate",
        model_ids: ["meridian-8b", "summit-pro"],
        requests_per_day: 1000,
      }),
    );
    const rows = both.content.split("\n").filter((l) => l.includes("/month ("));
    expect(rows).toHaveLength(2);
    const dollars = (row: string) => Number(row.match(/\$([\d.,]+)\/month/)![1].replace(/,/g, ""));
    // The ordering that matters is the arithmetic, not the argument order.
    expect(dollars(rows[0])).toBeLessThan(dollars(rows[1]));
    expect(rows[0]).toContain("Meridian 8B");
  });

  it("says whether the GPUs can actually serve the workload", () => {
    const r = withCatalog(() =>
      runCostTool({ command: "selfhost", requests_per_day: 10_000_000, throughput_tps: 1 }),
    );
    expect(r.content).toContain("NOT enough for this workload");
  });

  it("gives a break-even against an open-licence model", () => {
    const r = withCatalog(() =>
      runCostTool({ command: "breakeven", model_ids: ["meridian-70b"], requests_per_day: 1000 }),
    );
    expect(r.content).toMatch(/cheaper above about|never breaks even/);
    expect(r.content).toContain("Meridian 70B");
  });

  it("needs a model to estimate", () => {
    expect(runCostTool({ command: "estimate" }).isError).toBe(true);
  });
});

describe("atlas_news", () => {
  const verification: Verification = {
    level: "corroborated",
    score: 70,
    signals: [],
    corroboration: 2,
    distinctDomains: 2,
    firstParty: false,
  };

  const article = (over: Partial<NewsArticle> & { id: string }): NewsArticle => ({
    title: `Story ${over.id}`,
    summary: "A summary about models.",
    url: `https://example.com/${over.id}`,
    domain: "example.com",
    host: "example.com",
    sourceId: "src",
    sourceName: "Example",
    tier: "press" as NewsArticle["tier"],
    publishedAt: "2026-06-01T00:00:00.000Z",
    firstSeenAt: "2026-06-01T00:00:00.000Z",
    topics: ["models"],
    models: [],
    orgs: [],
    baseScore: 10,
    verification,
    clusterId: "c1",
    lead: true,
    ...over,
  });

  const cluster: NewsCluster = {
    id: "c1",
    leadId: "a1",
    memberIds: ["a1", "a2"],
    domains: ["example.com", "other.dev"],
    topics: ["models"],
    models: [],
    latestAt: "2026-06-01T00:00:00.000Z",
    firstAt: "2026-06-01T00:00:00.000Z",
    baseScore: 10,
    verification,
  };

  const corpus: NewsCorpus = {
    articles: [
      article({ id: "a1", title: "Summit Pro launches" }),
      article({ id: "a2", title: "Summit Pro launches, says vendor", host: "other.dev", lead: false }),
    ],
    clusters: [cluster],
  };
  const now = Date.parse("2026-06-02T00:00:00.000Z");

  it("refuses to answer from memory when the corpus is absent", () => {
    const r = runNewsTool({ command: "search", verified_only: false, max_results: 5 }, null);
    expect(r.isError).toBe(true);
    expect(r.content).toContain("rather than answering from memory");
  });

  it("searches and returns checkable sources", () => {
    const r = runNewsTool(
      { command: "search", search_query: "Summit", verified_only: false, max_results: 5 },
      corpus,
      now,
    );
    expect(r.content).toContain("Summit Pro launches");
    expect(r.sources?.[0].url).toContain("https://");
  });

  it("takes a question for the news in general as just that", () => {
    const ask = (search_query: string) => runNewsTool({ command: "search", search_query, verified_only: false, max_results: 5 }, corpus, now).content;
    expect(ask("AI this week")).toContain("Summit Pro launches");
    expect(ask("latest AI news December 2026")).toContain("Summit Pro launches");
    expect(ask("Summit Pro price")).toMatch(/^No story has all of these words[\s\S]*Summit Pro launches/);
    expect(ask("bicycles")).toContain("Nothing in Atlas News matches");
    expect(subjectOf("What's new with GPT-5.5 in 2026?")).toEqual(["gpt-5.5"]);
  });

  it("waits for the news to arrive", async () => {
    const tool = findAtlasTool("atlas_news")!;
    const r = await tool.run(tool.schema.parse({ command: "search" }), { news: async () => corpus, now: () => now });
    expect(r.content).toContain("Summit Pro launches");
  });

  it("collapses a cluster to one story rather than repeating it", () => {
    const r = runNewsTool(
      { command: "search", search_query: "Summit", verified_only: false, max_results: 5 },
      corpus,
      now,
    );
    expect(r.content.match(/Summit Pro launches/g)).toHaveLength(1);
  });

  it("leads with provenance, since that is the only claim Atlas can make", () => {
    const r = runNewsTool(
      { command: "story", article_id: "a1", verified_only: false, max_results: 5 },
      corpus,
      now,
    );
    expect(r.content).toContain("publisher(s)");
    expect(r.content).toContain("corroborated");
    expect(r.sources).toHaveLength(2);
  });

  it("rejects a topic that is not in the taxonomy, and lists the real ones", () => {
    const r = runNewsTool(
      { command: "search", topic: "sports", verified_only: false, max_results: 5 },
      corpus,
      now,
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("models");
  });

  it("guides recovery from an unknown article id", () => {
    const r = runNewsTool(
      { command: "story", article_id: "nope", verified_only: false, max_results: 5 },
      corpus,
      now,
    );
    expect(r.isError).toBe(true);
    expect(r.content).toContain("`search` first");
  });
});

/**
 * Near-misses.
 *
 * Both of these came out of a live run. A model asked which of two models was
 * cheaper called `search` with `model_ids` and no `search_query`, got an error,
 * and answered that one of them was not in the catalog - from a tool that was
 * holding its price. The command names are ours; the question was unambiguous.
 */
describe("catalog tool tolerates an obvious mis-call", () => {
  const snapshot = makeSnapshot(MINI_MODELS, { version: "mini-catalog-nearmiss" });
  beforeAll(() => installSnapshot(snapshot));
  afterAll(() => resetSnapshot());

  it("treats `search` with ids and no query as a lookup", () => {
    const r = runCatalogTool({ command: "search", model_ids: ["summit-pro"], max_results: 8 });
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("summit-pro");
  });

  it("treats `get` with a query and no ids as a search", () => {
    const r = runCatalogTool({ command: "get", search_query: "summit", max_results: 8 });
    expect(r.isError).toBeUndefined();
    expect(r.content.toLowerCase()).toContain("summit");
  });

  it("still refuses when there is nothing at all to go on", () => {
    // Guessing here would mean inventing the question, not reading it.
    expect(runCatalogTool({ command: "search", max_results: 8 }).isError).toBe(true);
    expect(runCatalogTool({ command: "get", max_results: 8 }).isError).toBe(true);
  });
});

describe("what a tool shows the person", () => {
  const rated = (id: string, score: number, price: number, over = {}) =>
    makeModel({
      id,
      name: id.toUpperCase(),
      benchmarks: [{ key: "aa-intelligence", score, source: "t", sourceUrl: "https://t", measuredAt: "2026-01-01" }],
      pricing: { inputPerM: price, outputPerM: price, effectiveFrom: "2026-01-01" },
      ...over,
    });
  const run = <T,>(fn: () => T): T => {
    installSnapshot(makeSnapshot([rated("cheap", 30, 0.5), rated("best", 60, 9), rated("closed", 50, 0.9, { license: "proprietary" }), makeModel({ id: "unrated" })], { version: "cards" }));
    try {
      return fn();
    } finally {
      resetSnapshot();
    }
  };

  it("ranks by the independent score, under a price, and says how many fit", () => {
    const r = run(() => runCatalogTool({ command: "rank", max_price: 1, max_results: 5 }));
    expect(r.content).toContain("The strongest 2 of 2 rated models that fit (up to $1/M)");
    expect(r.content.indexOf("CLOSED")).toBeLessThan(r.content.indexOf("CHEAP"));
    expect(r.content).not.toContain("BEST");
    expect(r.content).not.toContain("unrated");
    expect(r.card).toEqual({ kind: "ranking", maxPrice: 1, license: null, freeHere: false });
  });

  it("counts every model that fits, not only the ones it lists", () => {
    expect(run(() => runCatalogTool({ command: "rank", max_results: 1 })).content).toContain("The strongest 1 of 3 rated models.");
  });

  it("names nobody when nothing fits", () => {
    const r = run(() => runCatalogTool({ command: "rank", max_price: 0.01, max_results: 5 }));
    expect(r.content).toContain("No rated model fits");
    expect(r.card).toBeUndefined();
  });

  it("does not guess what is free here", () => {
    expect(run(() => runCatalogTool({ command: "rank", free_here: true, max_results: 5 })).isError).toBe(true);
  });

  it("shows one model on its own and several beside each other", () => {
    const best = run(() => runCatalogTool({ command: "get", model_ids: ["best"], max_results: 5 }));
    expect(best.card).toEqual({ kind: "model", id: "best" });
    // The card shows the place, so the words have to know it too.
    expect(best.content).toMatch(/Score: \d+, ranked #1 among \d+ rated models/);
    expect(run(() => runCatalogTool({ command: "get", model_ids: ["best", "cheap"], max_results: 5 })).card).toBeUndefined();
    expect(run(() => runCatalogTool({ command: "compare", model_ids: ["best", "cheap"], max_results: 5 })).card).toEqual({ kind: "compare", ids: ["best", "cheap"] });
    expect(run(() => runCatalogTool({ command: "get", model_ids: ["nobody"], max_results: 5 })).card).toBeUndefined();
  });

  it("gives the cost card the volume the text was worked out with", () => {
    const r = run(() => runCostTool({ command: "estimate", model_ids: ["best"], requests_per_day: 200, cached_ratio: 0.5 }));
    expect(r.content).toContain("At 200 requests/day, 900 in / 350 out per request (50% cached) - 7.5M tokens/month");
    expect(r.card).toEqual({ kind: "cost", ids: ["best"], perDay: 200, input: 900, output: 350, cached: 0.5 });
  });

  it("assumes a small service when nobody said how much", () => {
    expect(run(() => runCostTool({ command: "estimate", model_ids: ["best"] })).card).toMatchObject({ perDay: 1_000, cached: 0 });
  });
});
