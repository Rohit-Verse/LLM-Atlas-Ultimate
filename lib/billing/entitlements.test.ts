import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: () => null }));

import {
  FREE_ENTITLEMENTS,
  OPEN_ENTITLEMENTS,
  billingTestModeEnabled,
  flagAllowed,
  hasFeature,
  lowestPlanWith,
  lowestPlanWithLanes,
} from "./entitlements";
import { resolveEntitlements, testPlanFromCookies } from "./entitlements-server";
import { createMemoryStore } from "./subscriptions";

const sells = { enabled: true, testMode: false };

describe("entitlements", () => {
  it("open entitlements allow everything; free allows no paid feature", () => {
    expect(hasFeature(OPEN_ENTITLEMENTS, "deepResearch")).toBe(true);
    expect(hasFeature(FREE_ENTITLEMENTS, "deepResearch")).toBe(false);
    expect(flagAllowed(FREE_ENTITLEMENTS, "taskLoop")).toBe(false);
  });

  it("flags that are not plan features ignore the plan", () => {
    expect(flagAllowed(FREE_ENTITLEMENTS, "atlasDock")).toBe(true);
    expect(flagAllowed(FREE_ENTITLEMENTS, "chatCodeExec")).toBe(true);
  });

  it("names the cheapest plan that unlocks a feature or lane count", () => {
    expect(lowestPlanWith("learnCertificates").id).toBe("starter");
    expect(lowestPlanWith("deepResearch").id).toBe("pro");
    expect(lowestPlanWith("priorityRouting").id).toBe("max");
    expect(lowestPlanWithLanes(3).id).toBe("starter");
    expect(lowestPlanWithLanes(7).id).toBe("max");
  });

  it("test mode is on in development and opt-in in production", () => {
    expect(billingTestModeEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(billingTestModeEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(billingTestModeEnabled({ NODE_ENV: "production", ATLAS_BILLING_TEST_MODE: "1" })).toBe(true);
    expect(billingTestModeEnabled({ NODE_ENV: "development", ATLAS_BILLING_TEST_MODE: "off" })).toBe(false);
  });
});

describe("resolveEntitlements", () => {
  it("is open everywhere when the deployment sells no plans", async () => {
    const e = await resolveEntitlements({ userId: "u1", enabled: false, testPlan: "free" });
    expect(e.source).toBe("open");
  });

  it("signed-out visitors are on Free", async () => {
    const e = await resolveEntitlements({ userId: null, ...sells });
    expect(e).toMatchObject({ planId: "free", source: "default" });
  });

  it("honours the test-plan cookie only in test mode", async () => {
    expect((await resolveEntitlements({ userId: null, ...sells, testPlan: "max" })).planId).toBe("free");
    const t = await resolveEntitlements({ userId: null, enabled: true, testMode: true, testPlan: "max" });
    expect(t).toMatchObject({ planId: "max", source: "test", testMode: true });
    const bogus = await resolveEntitlements({ userId: null, enabled: true, testMode: true, testPlan: "gold" });
    expect(bogus).toMatchObject({ planId: "free", testMode: true });
  });

  it("resolves an active subscription to its plan", async () => {
    const store = createMemoryStore();
    await store.upsertSubscription({
      provider: "fake",
      providerSubscriptionId: "s1",
      userId: "u1",
      planId: "pro",
      interval: "month",
      currency: "USD",
      status: "active",
      cancelAtPeriodEnd: false,
      providerUpdatedAt: "2026-12-01T00:00:00Z",
    });
    const e = await resolveEntitlements({ userId: "u1", ...sells, store });
    expect(e).toMatchObject({ planId: "pro", source: "subscription", compareLanes: 6 });
    expect(hasFeature(e, "deepResearch")).toBe(true);
  });

  it("falls back to Free when the store fails", async () => {
    const store = { ...createMemoryStore(), subscriptionsFor: () => Promise.reject(new Error("down")) };
    expect((await resolveEntitlements({ userId: "u1", ...sells, store })).planId).toBe("free");
  });
});

describe("testPlanFromCookies", () => {
  it("reads one cookie out of a header", () => {
    expect(testPlanFromCookies("a=1; atlas-test-plan=pro; b=2", "atlas-test-plan")).toBe("pro");
    expect(testPlanFromCookies(null, "atlas-test-plan")).toBeNull();
  });
});
