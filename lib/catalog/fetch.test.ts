import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogSnapshot } from "./snapshot";

const snapshot = (version: string) => ({ version, origin: "sync", models: [{ id: "a" }], providers: [], diff: [], stats: { models: 1 } }) as unknown as CatalogSnapshot;
const state = vi.hoisted(() => ({ models: [] as unknown[], installed: [] as string[] }));
vi.mock("./snapshot", () => ({
  activeSnapshot: () => ({ models: state.models }),
  installSnapshot: (s: { version: string; models: unknown[] }) => {
    state.installed.push(s.version);
    state.models = s.models;
  },
}));

describe("the model list, fetched once by its version", () => {
  const fetched = vi.fn();
  let waitForCatalog: typeof import("./fetch").waitForCatalog;
  beforeEach(async () => {
    vi.resetModules();
    state.models = [];
    state.installed = [];
    fetched.mockReset();
    vi.stubGlobal("fetch", fetched);
    ({ waitForCatalog } = await import("./fetch"));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is asked for once, however many wait, and then nobody waits", async () => {
    fetched.mockResolvedValue(Response.json(snapshot("v 1")));
    const [a, b] = [waitForCatalog("v 1"), waitForCatalog("v 1")];
    expect(a).toBe(b);
    await a;
    expect(fetched.mock.calls.map(([to]) => to)).toEqual(["/api/v1/catalog/v%201"]);
    expect(state.installed).toEqual(["v 1"]);
    expect(waitForCatalog("v 1")).toBeNull();
  });

  it("is asked for again when the line breaks", async () => {
    fetched.mockRejectedValueOnce(new Error("gone")).mockResolvedValueOnce(Response.json(snapshot("v")));
    await waitForCatalog("v");
    expect(state.installed).toEqual(["v"]);
  });

  it("holds nobody up when it cannot be had", async () => {
    fetched.mockImplementation(async () => new Response("", { status: 500 }));
    await waitForCatalog("v");
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(state.installed).toEqual([]);
    expect(waitForCatalog("v")).toBeNull();
  });
});
