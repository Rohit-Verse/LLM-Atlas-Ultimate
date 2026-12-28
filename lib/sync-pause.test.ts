import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endSyncPause, nobodyAnswered, pauseSync, syncPauseLeft } from "./sync-pause";

const started = vi.hoisted(() => ({ tasks: [] as (() => Promise<void>)[], status: "failed", saved: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void started.tasks.push(task) }));
vi.mock("next/cache", () => ({ revalidateTag: () => {}, revalidatePath: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: () => null, isSupabaseServerConfigured: () => false }));
vi.mock("@/lib/shared-record", () => ({ sharedRecord: () => ({ read: async (mine: unknown) => mine, write: async () => void started.saved++ }) }));
vi.mock("./catalog/disk-cache", () => ({ readDiskRecord: async () => null, writeDiskRecord: async () => {} }));
vi.mock("./catalog/sync", async () => {
  const { BASELINE_SNAPSHOT } = await import("./catalog/baseline");
  return { runSync: async () => ({ ok: started.status === "ok", record: { ...BASELINE_SNAPSHOT, version: "new", origin: "synced", syncedAt: new Date().toISOString(), sources: { openrouter: { status: started.status }, nvidia: { status: "failed" } }, warnings: ["no line"], diff: [] } }) };
});
vi.mock("./news/sync", () => ({ runNewsSync: async () => ({ ok: false, record: { version: "empty", syncedAt: new Date().toISOString(), articles: [], clusters: [], results: { a: { status: started.status } }, warnings: [] } }) }));

const catalog = await import("./catalog/store");
const news = await import("./news/store");

afterEach(() => {
  started.tasks = [];
  started.saved = 0;
  endSyncPause("catalog");
  endSyncPause("news");
});

describe("a round through the sources", () => {
  it.each([
    ["models", () => catalog.getCatalogSnapshot({ start: false }), () => catalog.getCatalogSnapshot()],
    ["news", () => news.getNewsSnapshot({ start: false }), () => news.getNewsSnapshot()],
  ])("is started by a request and never by a page: %s", async (_, page, request) => {
    await page();
    expect(started.tasks).toHaveLength(0);
    await request();
    expect(started.tasks).toHaveLength(1);
  });

  it("in which nobody answered is not put away, and the next one waits", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    started.status = "failed";
    await catalog.getCatalogSnapshot();
    await news.getNewsSnapshot();
    for (const task of started.tasks.splice(0)) await task();
    expect(started.saved).toBe(0);
    expect((await catalog.getCatalogSnapshot()).origin).toBe("baseline");
    expect((await news.getNewsSnapshot()).origin).toBe("baseline");
    expect(started.tasks).toHaveLength(0);
  });

  it("in which one did is kept", async () => {
    started.status = "ok";
    await catalog.getCatalogSnapshot();
    for (const task of started.tasks.splice(0)) await task();
    expect(started.saved).toBe(1);
    expect((await catalog.getCatalogSnapshot()).version).toBe("new");
    expect(started.tasks).toHaveLength(0);
  });

  it("is waited for five minutes after a failure", () => {
    pauseSync("x", 1_000);
    expect(syncPauseLeft("x", 61_000)).toBe(240_000);
    expect(syncPauseLeft("x", 400_000)).toBe(0);
    expect(syncPauseLeft("y")).toBe(0);
  });

  it("knows an answer from none", () => {
    expect(nobodyAnswered([{ status: "failed" }, { status: "skipped" }])).toBe(true);
    expect(nobodyAnswered([{ status: "failed" }, { status: "not_modified" }])).toBe(false);
    expect(nobodyAnswered([])).toBe(false);
  });
});

it("no page or layout reads the lists in a way that starts a round", () => {
  const files = (readdirSync("app", { recursive: true }) as string[]).filter((f) => /(page|layout)\.tsx$/.test(f));
  expect(files.length).toBeGreaterThan(10);
  for (const f of files) expect(readFileSync(join("app", f), "utf8"), f).not.toMatch(/get(Catalog|News)Snapshot\(\)/);
});
