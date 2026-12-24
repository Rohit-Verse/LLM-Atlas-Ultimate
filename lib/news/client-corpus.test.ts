import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { forgetNews, loadNews } from "./client-corpus";

/** Loaded once, when somebody asks. A failure is not remembered, and never thrown: the page it runs on is not about news. */
const article = (id: string) => ({ id, title: id });

beforeEach(() => forgetNews());
afterEach(() => {
  vi.unstubAllGlobals();
  forgetNews();
});

const stubFetch = (impl: () => Promise<unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => (await impl()) as Response),
  );

describe("loadNews", () => {
  it("loads once and serves the rest from memory", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ articles: [article("a")], clusters: [] }),
    }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await loadNews();
    await loadNews();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await loadNews())?.articles).toHaveLength(1);
  });

  it("shares one request between concurrent callers", async () => {
    // The chat page and the dock can both be mounted; two requests for a body
    // neither of them renders is pure waste.
    const fetchMock = vi.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({ articles: [article("a")], clusters: [] }),
        }) as unknown as Response,
    );
    vi.stubGlobal("fetch", fetchMock);
    await Promise.all([loadNews(), loadNews()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stays null when the feed is down, rather than throwing into a chat page", async () => {
    stubFetch(async () => {
      throw new Error("offline");
    });
    await expect(loadNews()).resolves.toBeNull();
  });

  it("stays null on a non-200, and can be retried afterwards", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ articles: [article("a")], clusters: [] }),
      } as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    expect(await loadNews()).toBeNull();
    // A failure must not be cached as an answer — the feed comes back.
    expect(await loadNews()).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refuses a body that is not a corpus", async () => {
    stubFetch(async () => ({ ok: true, json: async () => ({ error: "nope" }) }));
    expect(await loadNews()).toBeNull();
  });
});
