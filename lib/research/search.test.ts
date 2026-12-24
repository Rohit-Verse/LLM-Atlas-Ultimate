import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetRefusals, isRefusal, ownerSearch, searchTheWeb } from "./search";

const RESULTS = `<html><a class="result__a" href="https://example.org/everest">Everest</a><a class="result__snippet" href="#">8,849 m</a></html>`;
/** What the search engine sends to a reader it takes for a program. */
const CHALLENGE = `<html><title>DuckDuckGo</title><p>Unfortunately, bots use DuckDuckGo too.</p>${"x".repeat(3_000)}</html>`;
const WIKI = { query: { pages: [{ title: "Mount Everest", index: 1, extract: "8,848.86 m.", fullurl: "https://en.wikipedia.org/wiki/Mount_Everest" }] } };

function net(over: Record<string, () => Response> = {}) {
  const hosts: string[] = [];
  const fetcher = vi.fn(async (url: string) => {
    const host = new URL(url).host;
    hosts.push(host);
    if (over[host]) return over[host]();
    if (host === "html.duckduckgo.com") return new Response(RESULTS);
    if (host === "en.wikipedia.org") return Response.json(WIKI);
    if (host === "hn.algolia.com") return Response.json({ hits: [] });
    if (host === "api.tavily.com") return Response.json({ results: [{ title: "T", url: "https://tavily.example", content: "c" }] });
    if (host === "api.search.brave.com") return Response.json({ web: { results: [{ title: "B", url: "https://brave.example", description: "d" }] } });
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { hosts, fetcher };
}
const refuses = { "html.duckduckgo.com": () => new Response(CHALLENGE, { status: 202 }) };
const ask = (n: ReturnType<typeof net>, o: object = {}) => searchTheWeb("Mount Everest height", 5, { env: {}, fetcher: n.fetcher, now: 1_000, ...o });

beforeEach(forgetRefusals);

describe("searchTheWeb", () => {
  it("uses the built-in search when it answers", async () => {
    const n = net();
    expect(await ask(n)).toEqual({ sources: [{ title: "Everest", url: "https://example.org/everest", snippet: "8,849 m" }] });
    expect(n.hosts).toEqual(["html.duckduckgo.com"]);
  });

  it("says so when that was refused, and brings what the open sources have", async () => {
    const r = await ask(net(refuses));
    expect(r.sources[0].url).toContain("wikipedia.org");
    expect(r.note).toBe("The general web search is not answering right now. These come from Wikipedia only.");
    expect(r.error).toBeUndefined();
  });

  it("leaves a search that refused alone for a while", async () => {
    const n = net(refuses);
    await ask(n);
    await ask(n, { now: 60_000 });
    expect(n.hosts.filter((h) => h.includes("duckduckgo"))).toHaveLength(1);
    await ask(n, { now: 11 * 60_000 });
    expect(n.hosts.filter((h) => h.includes("duckduckgo"))).toHaveLength(2);
  });

  it("never calls a refusal an empty result", async () => {
    const r = await ask(net({ ...refuses, "en.wikipedia.org": () => Response.json({}) }));
    expect(r.sources).toEqual([]);
    expect(r.error).toContain("not answering right now");
  });

  it("uses the owner's search for everybody, and does without it when it fails", async () => {
    const n = net();
    expect((await ask(n, { env: { TAVILY_API_KEY: "k" } })).sources[0].url).toBe("https://tavily.example");
    expect(n.hosts).toEqual(["api.tavily.com"]);
    const spent = net({ "api.tavily.com": () => new Response("", { status: 429 }) });
    expect((await ask(spent, { env: { TAVILY_API_KEY: "k" } })).sources[0].url).toBe("https://example.org/everest");
  });

  it("keeps to the person's own choice, and says why it did not work", async () => {
    expect((await ask(net(), { provider: "brave", key: "mine" })).sources[0].url).toBe("https://brave.example");
    expect((await ask(net(), { provider: "brave" })).error).toContain("Settings");
    const n = net({ "api.search.brave.com": () => new Response("", { status: 401 }) });
    expect(await ask(n, { provider: "brave", key: "wrong" })).toEqual({ sources: [], error: "Brave Search did not accept the key." });
    expect(n.hosts).toEqual(["api.search.brave.com"]);
  });

  it("does not spend the owner's key when the person has chosen another service", async () => {
    const n = net();
    await ask(n, { provider: "brave", env: { BRAVE_SEARCH_API_KEY: "owner" } });
    expect(n.hosts).toEqual([]);
  });
});

it("tells a refusal from an empty list", () => {
  expect(isRefusal(202, "")).toBe(true);
  expect(isRefusal(200, CHALLENGE)).toBe(true);
  expect(isRefusal(200, `<div class="no-results">No results.</div>${"x".repeat(5_000)}`)).toBe(false);
  expect(isRefusal(200, "<html></html>")).toBe(false);
});

it("takes the first key the owner has set", () => {
  expect(ownerSearch({})).toBeNull();
  expect(ownerSearch({ EXA_API_KEY: " ", TAVILY_API_KEY: "t" })).toEqual({ id: "tavily", key: "t" });
});
