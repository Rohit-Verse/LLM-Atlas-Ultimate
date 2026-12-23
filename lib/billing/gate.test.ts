import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { entitlementsFor, OPEN_ENTITLEMENTS } from "./entitlements";
import { allowanceBlock, planGate } from "./gate";
import { DEFAULT_PLAN, getPlan } from "./plans";

const headers = new Headers();
const free = async () => entitlementsFor(DEFAULT_PLAN, "default");
const spent = async () =>
  ({ ok: false, scope: "period", retryAfterMs: 86_400_000, spentMicroUsd: 2, limitMicroUsd: 1 }) as const;
const funded = async (ids: readonly string[]) => new Set(ids);

describe("allowanceBlock", () => {
  it("answers 402 with what the dialog needs, once the plan is spent", async () => {
    const res = (await allowanceBlock(headers, "u1", { entitlements: free, check: spent }))!;
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body).toMatchObject({ code: "plan_limit", limit: "period", plan: "free", upgradePlan: "starter" });
    expect(body.error).toContain("Free");
    expect(Date.parse(body.resetsAt)).toBeGreaterThan(Date.now());
  });

  it("offers no upgrade on the top plan", async () => {
    const max = async () => entitlementsFor(getPlan("max")!, "subscription");
    const res = (await allowanceBlock(headers, "u1", { entitlements: max, check: spent }))!;
    expect((await res.json()).upgradePlan).toBeNull();
  });

  it("never limits a signed-out caller, or a deployment that sells no plans", async () => {
    const check = vi.fn(spent);
    expect(await allowanceBlock(headers, null, { entitlements: free, check })).toBeNull();
    expect(await allowanceBlock(headers, "u1", { entitlements: async () => OPEN_ENTITLEMENTS, check })).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it("lets the call through when the ledger cannot be read", async () => {
    const check = async () => {
      throw new Error("down");
    };
    expect(await allowanceBlock(headers, "u1", { entitlements: free, check })).toBeNull();
  });
});

describe("planGate", () => {
  it("does not limit calls that run on the caller's own keys", async () => {
    const check = vi.fn(spent);
    const gate = await planGate(headers, "u1", ["a"], {}, { entitlements: free, check, funded: async () => new Set() });
    expect(gate.blocked).toBeNull();
    expect(gate.operatorFunded("a")).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });

  it("limits a run when any of its models is on Atlas's keys", async () => {
    const gate = await planGate(headers, "u1", ["a", "b"], {}, { entitlements: free, check: spent, funded: async () => new Set(["b"]) });
    expect(gate.blocked?.status).toBe(402);
    expect([gate.operatorFunded("a"), gate.operatorFunded("b")]).toEqual([false, true]);
  });

  it("skips the routing work for a signed-out caller", async () => {
    const f = vi.fn(funded);
    expect((await planGate(headers, null, ["a"], {}, { funded: f })).blocked).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});
