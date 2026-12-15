import "server-only";
import {
  FREE_ENTITLEMENTS,
  OPEN_ENTITLEMENTS,
  billingTestModeEnabled,
  entitlementsFor,
  parseTestPlan,
  type Entitlements,
} from "./entitlements";
import { DEFAULT_PLAN, getPlan, pricingPageEnabled } from "./plans";
import { createSupabaseStore, resolvePlan, type BillingStore } from "./subscriptions";

/**
 * Resolve the entitlements for one request, in this order:
 *
 *   1. No plans sold here (pricing off)          → everything open
 *   2. Billing test mode and a test-plan cookie  → that plan
 *   3. Signed out                                → Free
 *   4. Subscriptions and grants                  → the highest live plan
 *
 * Any failure reading subscriptions resolves to Free rather than throwing: a
 * paying user briefly seeing Free is recoverable, a 500 on every gated call is not.
 */
export async function resolveEntitlements(opts: {
  userId: string | null | undefined;
  testPlan?: string | null;
  /** Overrides for tests. */
  enabled?: boolean;
  testMode?: boolean;
  store?: BillingStore | null;
}): Promise<Entitlements> {
  if (!(opts.enabled ?? pricingPageEnabled())) return OPEN_ENTITLEMENTS;

  const testMode = opts.testMode ?? billingTestModeEnabled();
  if (testMode) {
    const plan = parseTestPlan(opts.testPlan);
    if (plan) return entitlementsFor(plan, "test", true);
  }

  const free = { ...FREE_ENTITLEMENTS, testMode };
  if (!opts.userId) return free;

  const store = opts.store === undefined ? createSupabaseStore() : opts.store;
  if (!store) return free;
  try {
    const [subs, grants] = await Promise.all([store.subscriptionsFor(opts.userId), store.grantsFor(opts.userId)]);
    const rank = (id: string) => getPlan(id)?.rank ?? -1;
    const resolved = resolvePlan(subs, grants, rank, DEFAULT_PLAN.id);
    const plan = getPlan(resolved.planId) ?? DEFAULT_PLAN;
    return entitlementsFor(plan, resolved.source, testMode);
  } catch {
    return free;
  }
}

/** Read the test-plan cookie from a request's Cookie header. */
export function testPlanFromCookies(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}
