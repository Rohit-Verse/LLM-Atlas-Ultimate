import { afterEach, describe, expect, it, vi } from "vitest";
import { withRuntime } from "./artifact-runtime-load";

const page = (origin: string, file: string) => `<!doctype html><script src="${origin}/artifact-runtime/${file}"></script><p>hi</p>`;

afterEach(() => vi.unstubAllGlobals());

describe("a page with its libraries", () => {
  it("has them written into it on a local address, where its frame cannot fetch them", async () => {
    const fetch = vi.fn(async () => new Response("window.lib = 1;"));
    vi.stubGlobal("fetch", fetch);
    const doc = page("http://localhost:3110", "one.js");
    const [a, b] = await Promise.all([withRuntime(doc, "http://localhost:3110"), withRuntime(doc, "http://localhost:3110")]);
    expect(a).toContain("window.lib = 1;");
    expect(a).not.toContain("src=");
    expect(b).toBe(a);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("stays as it is on a public one", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const doc = page("https://atlas.example", "one.js");
    expect(await withRuntime(doc, "https://atlas.example")).toBe(doc);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks again for one that could not be read, and says so by leaving it linked", async () => {
    const doc = page("http://localhost:3110", "two.js");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    expect(await withRuntime(doc, "http://localhost:3110")).toContain("/artifact-runtime/two.js");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("window.two = 2;")));
    expect(await withRuntime(doc, "http://localhost:3110")).toContain("window.two = 2;");
  });
});
