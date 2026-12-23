import { beforeEach, describe, expect, it, vi } from "vitest";
import { installSnapshot, resetSnapshot } from "@/lib/catalog/snapshot";
import { makeModel, makeSnapshot } from "@/lib/catalog/__fixtures__/snapshots";

const env = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("@/lib/hooks/use-route-env", () => ({ routeEnvNow: () => env.now }));
import { paidUsd } from "./paid";

const price = { inputPerM: 1, outputPerM: 2, effectiveFrom: "2026-01-01" };

describe("paidUsd", () => {
  beforeEach(() => {
    resetSnapshot();
    installSnapshot(
      makeSnapshot([
        makeModel({ id: "on-nvidia", pricing: price, routes: [{ provider: "nvidia", model: "a" }, { provider: "openrouter", model: "x/a" }] }),
        makeModel({ id: "metered", pricing: price, routes: [{ provider: "openrouter", model: "x/b" }] }),
      ]),
    );
    env.now = { configured: ["nvidia", "openrouter"], userKeys: ["openrouter"] };
  });

  it("is nothing for a model served free here, whatever it lists at", () => {
    expect(paidUsd("on-nvidia", 1_000_000, 1_000_000)).toBe(0);
  });
  it("is the list price on the person's own key", () => {
    expect(paidUsd("metered", 1_000_000, 1_000_000)).toBeCloseTo(3, 10);
  });
  it("falls back to the list price until it is known who serves it", () => {
    env.now = null;
    expect(paidUsd("on-nvidia", 1_000_000, 0)).toBeCloseTo(1, 10);
  });
});
