import { describe, it, expect, beforeEach } from "vitest";
import { makeModel, makeSnapshot } from "./__fixtures__/snapshots";
import type { CatalogModel } from "./types";
import { installSnapshot, resetSnapshot } from "./snapshot";
import { NO_PROVIDERS, type RouteEnv } from "./availability";
import {
  FREE_LIMIT,
  OWN_LIMIT,
  RECENT_LIMIT,
  firstPickable,
  pickerSections,
} from "./picker";

// The picker's contract, pinned.
//
// Two of these are load-bearing rather than cosmetic, and the rest of the app
// leans on them: nothing that is not free may appear under Free, and nothing the
// sync retired may appear anywhere. Everything else here is ordering and caps.

const OPERATOR: RouteEnv = { configured: ["nvidia", "openrouter"] };
const OPERATOR_WITH_KEY: RouteEnv = { ...OPERATOR, userOpenRouterKey: true };

/** A model served free by the operator's NVIDIA key. */
function freeModel(id: string, over: Partial<CatalogModel> = {}) {
  return makeModel({
    id,
    provider: "Meta",
    license: "open",
    routes: [{ provider: "nvidia", model: `meta/${id}` }],
    pricing: { inputPerM: 0, outputPerM: 0, effectiveFrom: "2026-01-01" },
    ...over,
  });
}

/** A metered OpenRouter model — free to nobody. */
function paidModel(id: string, brand: string, price: number, over: Partial<CatalogModel> = {}) {
  return makeModel({
    id,
    provider: brand,
    license: "proprietary",
    routes: [{ provider: "openrouter", model: `${brand.toLowerCase()}/${id}` }],
    pricing: { inputPerM: price, outputPerM: price * 4, effectiveFrom: "2026-01-01" },
    ...over,
  });
}

function score(id: string, value: number) {
  return {
    benchmarks: [
      { key: "mmlu", score: value, source: "t", sourceUrl: "https://t", measuredAt: "2026-01-01" },
    ],
  };
}

beforeEach(() => {
  resetSnapshot();
});

describe("free comes first, and only free is in it", () => {
  beforeEach(() => {
    installSnapshot(
      makeSnapshot([
        freeModel("free-a", score("free-a", 70)),
        freeModel("free-b", score("free-b", 60)),
        paidModel("paid-a", "Anthropic", 3, score("paid-a", 95)),
        paidModel("paid-b", "OpenAI", 2, score("paid-b", 90)),
      ]),
    );
  });

  it("puts every zero-cost model in `free` and nothing else", () => {
    const { free } = pickerSections(OPERATOR);
    expect(free.map((r) => r.model.id).sort()).toEqual(["free-a", "free-b"]);
    for (const row of free) expect(row.availability.kind).toBe("free");
  });

  it("never leaks a metered model into `free`, even a very capable one", () => {
    // `paid-a` outscores both free models; ordering must not promote it.
    for (const env of [NO_PROVIDERS, OPERATOR, OPERATOR_WITH_KEY]) {
      const { free } = pickerSections(env);
      expect(free.some((r) => r.model.id === "paid-a")).toBe(false);
      for (const row of free) expect(row.availability.kind).toBe("free");
    }
  });

  it("orders free by capability, strongest first", () => {
    expect(pickerSections(OPERATOR).free.map((r) => r.model.id)).toEqual(["free-a", "free-b"]);
  });

  it("offers paid models whether or not a key is connected", () => {
    const withoutKey = pickerSections(OPERATOR);
    const withKey = pickerSections(OPERATOR_WITH_KEY);
    const ids = (s: typeof withKey) => s.own.map((r) => r.model.id);
    expect(ids(withoutKey)).toEqual(["paid-a", "paid-b"]);
    expect(ids(withKey)).toEqual(["paid-a", "paid-b"]);
    // What changes is who pays, not whether it is offered.
    expect(withoutKey.own[0].availability.kind).toBe("needs_key");
    expect(withKey.own[0].availability.kind).toBe("your_key");
  });
});

describe("the lists stay short", () => {
  it("shows the strongest of each, and counts them all", () => {
    const free = Array.from({ length: FREE_LIMIT + 7 }, (_, i) => freeModel(`f-${i}`, score(`f-${i}`, 60 - i)));
    const own = Array.from({ length: OWN_LIMIT + 4 }, (_, i) => paidModel(`p-${i}`, `Brand${i}`, 1, score(`p-${i}`, 90 - i)));
    installSnapshot(makeSnapshot([...free, ...own], { version: "many" }));
    const s = pickerSections(OPERATOR);
    expect(s.free.map((r) => r.model.id)).toEqual(free.slice(0, FREE_LIMIT).map((m) => m.id));
    expect(s.own.map((r) => r.model.id)).toEqual(own.slice(0, OWN_LIMIT).map((m) => m.id));
    expect(s.counts).toEqual({ free: free.length, own: own.length, total: free.length + own.length });
  });

  it("finds the rest by name or maker", () => {
    const own = Array.from({ length: OWN_LIMIT + 4 }, (_, i) => paidModel(`p-${i}`, i > OWN_LIMIT ? "Faraway" : "Near", 1, score(`p-${i}`, 90 - i)));
    installSnapshot(makeSnapshot(own, { version: "search" }));
    expect(pickerSections(OPERATOR, { query: "faraway" }).own.map((r) => r.model.id)).toEqual([`p-${OWN_LIMIT + 1}`, `p-${OWN_LIMIT + 2}`, `p-${OWN_LIMIT + 3}`]);
  });
});

describe("retired models are gone", () => {
  beforeEach(() => {
    installSnapshot(
      makeSnapshot([
        freeModel("live"),
        // What the sync produces for a model the providers stopped serving:
        // deprecated, with its routes stripped.
        freeModel("retired", { status: "deprecated", routes: [] }),
        makeModel({ id: "announced", status: "upcoming", routes: [] }),
      ]),
    );
  });

  it("omits a deprecated model from every section", () => {
    const s = pickerSections(OPERATOR);
    const ids = [
      ...s.recent.map((r) => r.model.id),
      ...s.free.map((r) => r.model.id),
      ...s.own.map((r) => r.model.id),
    ];
    expect(ids).not.toContain("retired");
    expect(ids).not.toContain("announced");
    expect(ids).toContain("live");
  });

  it("omits it from a search too, so it cannot be typed back into existence", () => {
    const s = pickerSections(OPERATOR, { query: "retired" });
    expect(s.free).toEqual([]);
    expect(s.own).toEqual([]);
  });

  it("drops it from what was used lately rather than offering a dead pick", () => {
    expect(pickerSections(OPERATOR, { recentIds: ["retired"] }).recent).toEqual([]);
  });

  it("refuses to resolve it through firstPickable", () => {
    expect(firstPickable(OPERATOR, ["retired", "live"])).toBe("live");
    expect(firstPickable(OPERATOR, ["retired"])).toBeUndefined();
  });
});

describe("used lately", () => {
  const free = Array.from({ length: FREE_LIMIT + 5 }, (_, i) => freeModel(`f-${i}`, score(`f-${i}`, 60 - i)));
  const far = free.slice(FREE_LIMIT).map((m) => m.id);
  beforeEach(() => {
    installSnapshot(makeSnapshot(free, { version: "recent" }));
  });

  it("brings back what the short lists leave out, in the order it was used", () => {
    expect(pickerSections(OPERATOR, { recentIds: [far[2], far[0]] }).recent.map((r) => r.model.id)).toEqual([far[2], far[0]]);
  });

  it("does not repeat a model that is in the list anyway", () => {
    expect(pickerSections(OPERATOR, { recentIds: ["f-0", far[0]] }).recent.map((r) => r.model.id)).toEqual([far[0]]);
  });

  it("is short", () => {
    expect(pickerSections(OPERATOR, { recentIds: far }).recent).toHaveLength(RECENT_LIMIT);
  });

  it("stands down while something is typed", () => {
    expect(pickerSections(OPERATOR, { recentIds: far, query: "f-1" }).recent).toEqual([]);
  });
});

describe("capability requirements and exclusions", () => {
  beforeEach(() => {
    installSnapshot(
      makeSnapshot([
        freeModel("plain"),
        freeModel("agentic", {
          capabilities: { toolUse: true, structuredOutput: true, reasoning: false, caching: false },
        }),
        freeModel("seeing", { modalities: ["text", "vision"] }),
      ]),
    );
  });

  it("honours a tools requirement", () => {
    const s = pickerSections(OPERATOR, { require: { tools: true } });
    expect(s.free.map((r) => r.model.id)).toEqual(["agentic"]);
  });

  it("honours a vision requirement", () => {
    const s = pickerSections(OPERATOR, { require: { vision: true } });
    expect(s.free.map((r) => r.model.id)).toEqual(["seeing"]);
  });

  it("omits already-selected models so a multi-picker cannot double-add", () => {
    const s = pickerSections(OPERATOR, { exclude: ["plain", "agentic"] });
    expect(s.free.map((r) => r.model.id)).toEqual(["seeing"]);
  });

  it("applies requirements to firstPickable too", () => {
    expect(firstPickable(OPERATOR, ["plain", "agentic"], { tools: true })).toBe("agentic");
  });
});

describe("an unknown environment shows nothing rather than guessing", () => {
  beforeEach(() => {
    installSnapshot(makeSnapshot([freeModel("a"), paidModel("p", "Acme", 2)]));
  });

  it("returns empty sections until the provider list has loaded", () => {
    const s = pickerSections(null);
    expect(s.free).toEqual([]);
    expect(s.own).toEqual([]);
    expect(s.counts.total).toBe(0);
    expect(firstPickable(null, ["a"])).toBeUndefined();
  });
});

describe("counts describe the whole catalog, not the visible slice", () => {
  it("counts what the picker would offer, not what the catalog holds", () => {
    // A section heading that says 3 while listing 1 is the small dishonesty this
    // whole module exists to remove — so `require` narrows the counts too.
    installSnapshot(
      makeSnapshot(
        [
          freeModel("plain-a"),
          freeModel("plain-b"),
          freeModel("agentic", {
            capabilities: {
              toolUse: true,
              structuredOutput: false,
              reasoning: false,
              caching: false,
            },
          }),
        ],
        { version: "caps" },
      ),
    );

    expect(pickerSections(OPERATOR).counts.free).toBe(3);
    const narrowed = pickerSections(OPERATOR, { require: { tools: true } });
    expect(narrowed.counts.free).toBe(1);
    expect(narrowed.free).toHaveLength(1);
    // The browse-all footer still offers the whole catalog, so `total` does not
    // narrow with it.
    expect(narrowed.counts.total).toBe(3);
  });

  it("does not count models a multi-picker has already selected", () => {
    installSnapshot(
      makeSnapshot([freeModel("a"), freeModel("b"), freeModel("c")], { version: "excl" }),
    );
    expect(pickerSections(OPERATOR, { exclude: ["a", "b"] }).counts.free).toBe(1);
  });
});
