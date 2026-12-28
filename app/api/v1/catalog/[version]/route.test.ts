import { describe, expect, it, vi } from "vitest";

const now = vi.hoisted(() => ({ version: "abc", origin: "sync", models: [] }));
vi.mock("@/lib/catalog/baseline", () => ({ BASELINE_SNAPSHOT: { version: "baseline-9", origin: "baseline", models: [] } }));
vi.mock("@/lib/catalog/store", () => ({ getCatalogSnapshot: async () => now }));
import { GET } from "./route";

const ask = (version: string) => GET(new Request("http://x"), { params: Promise.resolve({ version }) });

describe("the model list by its version", () => {
  it("is kept for long when it is the one asked for", async () => {
    const res = await ask("abc");
    expect(res.headers.get("cache-control")).toContain("s-maxage=2592000");
    expect((await res.json()).version).toBe("abc");
  });

  it("is what there is when it is another one, and nobody keeps that", async () => {
    const res = await ask("old");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).version).toBe("abc");
  });

  it("is the one in the bundle for a page that was built with it, also when there is a newer one", async () => {
    const res = await ask("baseline-9");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).version).toBe("baseline-9");
  });
});
