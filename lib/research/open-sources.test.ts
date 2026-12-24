import { describe, expect, it, vi } from "vitest";
import { askOpenSources, interleave, keywords, openSourcesFor } from "./open-sources";

const labels = (q: string) => openSourcesFor(q).map((s) => s.label);
const NOW = Date.parse("2026-12-24T00:00:00Z");

const WIKI = {
  query: {
    pages: [
      { title: "Mount Everest expedition", index: 0, extract: "An expedition.", fullurl: "https://en.wikipedia.org/wiki/Expedition" },
      { title: "Mount Everest", index: 1, extract: "Its height was most recently\nmeasured in 2020 as 8,848.86 m.", fullurl: "https://en.wikipedia.org/wiki/Mount_Everest" },
      { title: "Empty", index: 3, extract: "", fullurl: "https://en.wikipedia.org/wiki/Empty" },
    ],
  },
};
const HN = { hits: [{ title: "Mount Everest grows by nearly a metre", url: "https://www.bbc.com/news/world-asia-55218443", points: 12, created_at_i: 1607496890, objectID: "25356043" }, { title: "Ask HN: how high is Mount Everest?", objectID: "7", points: 3, created_at_i: 1607496890, story_text: "Is it <b>really</b> that high?" }, { title: "A mount for your camera", url: "https://camera.example", points: 900, objectID: "8" }] };
const SO = { items: [{ title: "Fix &quot;undefined is not a function&quot;", question_id: 42, excerpt: "Call it <span class=\"highlight\">after</span> it is set&hellip; see https:&#x2F;&#x2F;react.dev" }] };
const PAPERS = { meta: { notice: "Get a key" }, results: [{ id: "https://openalex.org/W1", display_name: "Attention Is All You Need", doi: "https://doi.org/10.48550/arxiv.1706.03762", publication_year: 2017, cited_by_count: 9, abstract_inverted_index: { The: [0], models: [2, 4], dominant: [1], and: [3] } }] };

const fetcher = (over: Record<string, () => Response> = {}) =>
  vi.fn(async (url: string) => {
    const host = new URL(url).host;
    if (over[host]) return over[host]();
    if (host === "en.wikipedia.org") return Response.json(WIKI);
    if (host === "hn.algolia.com") return Response.json(HN);
    if (host === "api.stackexchange.com") return Response.json(SO);
    return Response.json(PAPERS);
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("keywords", () => {
  it("keeps what carries the question", () => {
    expect(keywords("What is the height of Mount Everest?")).toEqual(["height", "Mount", "Everest"]);
    expect(keywords("latest news about Next.js 16 and node.js.")).toEqual(["Next.js", "16", "node.js"]);
  });
  it("reads other scripts, and gives up on nothing but filler", () => {
    expect(keywords("東京 天気")).toEqual(["東京", "天気"]);
    expect(keywords("what is it")).toEqual([]);
  });
  it("asks for a few words only: every one has to match", () => {
    expect(keywords("alpha beta gamma delta epsilon zeta eta")).toHaveLength(5);
  });
});

describe("whom to ask", () => {
  it("depends on the question", () => {
    expect(labels("How tall is Mount Everest?")).toEqual(["Wikipedia", "Hacker News"]);
    expect(labels("TypeError: undefined is not a function in React")).toEqual(["Stack Overflow", "Wikipedia", "Hacker News"]);
    expect(labels("papers on attention in language models")).toEqual(["OpenAlex", "Wikipedia", "Hacker News"]);
    expect(labels("latest news on Kimi")).toEqual(["Hacker News", "Wikipedia"]);
  });
});

describe("askOpenSources", () => {
  it("brings results with an address and some text, from each in turn", async () => {
    const f = fetcher();
    const { sources, from } = await askOpenSources("How tall is Mount Everest?", 5, f, NOW);
    expect(sources.map((s) => s.url)).toEqual([
      "https://en.wikipedia.org/wiki/Mount_Everest",
      "https://www.bbc.com/news/world-asia-55218443",
      "https://en.wikipedia.org/wiki/Expedition",
      "https://news.ycombinator.com/item?id=7",
    ]);
    expect(sources[0].snippet).toBe("Its height was most recently measured in 2020 as 8,848.86 m.");
    expect(sources[1].snippet).toContain("2020-12-09");
    expect(sources[3].snippet).toContain("Is it really that high?");
    expect(from).toEqual(["Wikipedia", "Hacker News"]);
  });

  it("asks for recent stories when the question is about now", async () => {
    const f = fetcher();
    await askOpenSources("latest news on Kimi", 5, f, NOW);
    const url = String(f.mock.calls.map((c) => c[0]).find((u) => String(u).includes("algolia")));
    expect(decodeURIComponent(url)).toContain(`created_at_i>${NOW / 1000 - 120 * 86_400}`);
  });

  it("reads questions about code and papers", async () => {
    const code = await askOpenSources("undefined is not a function", 5, fetcher(), NOW);
    expect(code.sources[0]).toEqual({ title: 'Fix "undefined is not a function" (Stack Overflow)', url: "https://stackoverflow.com/q/42", snippet: "Call it after it is set… see https://react.dev" });
    const paper = await askOpenSources("the attention paper", 5, fetcher(), NOW);
    expect(paper.sources[0]).toEqual({ title: "Attention Is All You Need", url: "https://doi.org/10.48550/arxiv.1706.03762", snippet: "Paper from 2017, cited 9 times. The dominant models and models" });
  });

  it("goes on without one that fails", async () => {
    const f = fetcher({ "en.wikipedia.org": () => new Response("busy", { status: 503 }), "hn.algolia.com": () => { throw new Error("down"); } });
    expect(await askOpenSources("How tall is Mount Everest?", 5, f, NOW)).toEqual({ sources: [], from: [] });
  });
});

it("takes one from each in turn", () => {
  expect(interleave([[1, 2, 3], [], [4]])).toEqual([1, 4, 2, 3]);
  expect(interleave([])).toEqual([]);
});
