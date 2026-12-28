import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { BASELINE_SNAPSHOT } from "@/lib/catalog/baseline";
import { BASELINE_NEWS_SNAPSHOT } from "@/lib/news/baseline";

const { now } = vi.hoisted(() => ({ now: { origin: "baseline" } }));
vi.mock("@/lib/catalog/store", () => ({ getCatalogSnapshot: async () => ({ ...BASELINE_SNAPSHOT, ...now }) }));
vi.mock("@/lib/news/store", () => ({ getNewsSnapshot: async () => ({ ...BASELINE_NEWS_SNAPSHOT, ...now }), isStale: () => false }));

const { GET: models } = await import("./catalog/route");
const { GET: news } = await import("./news/route");

const asked = [
  [models, "catalog"],
  [models, "catalog?fields=stats"],
  [models, "catalog?fields=relief"],
  [news, "news?limit=300"],
  [news, "news?fields=headlines"],
] as const;

describe("what a cache in front of the server may keep", () => {
  it.each(asked)("not what a new server says before it has gathered anything: %#", async (get, path) => {
    now.origin = "baseline";
    expect((await get(new NextRequest(`http://a.test/api/v1/${path}`))).headers.get("cache-control")).toBe("no-store");
    now.origin = "synced";
    expect((await get(new NextRequest(`http://a.test/api/v1/${path}`))).headers.get("cache-control")).toContain("s-maxage=3600");
  });
});
