import { PERIOD_MS } from "./allowance";
import type { EntitlementSource } from "./entitlements";
import { resolveEntitlements } from "./entitlements-server";
import { spendSince } from "./ledger";
import { DEFAULT_PLAN, getPlan, nextPlan } from "./plans";
import { grantsAccess, type ProviderId } from "./provider";
import { createSupabaseStore, resolvePlan, type BillingStore } from "./subscriptions";

/**
 * Everything the account page and GET /api/v1/account/usage show: the plan in
 * force, where it comes from, how much of its allowance is spent, and the
 * subscription behind it (if any).
 *
 * The plan comes from `resolveEntitlements` and the windows from `allowance.ts`,
 * the same two the gate uses, so this page never disagrees with a refusal.
 */
export interface AccountSummary {
  plan: { id: string; name: string; source: EntitlementSource; until: string | null };
  usage: { period: Window; burst: Window & { hours: number } };
  subscription: {
    provider: ProviderId;
    status: string;
    interval: "month" | "year";
    currency: "INR" | "USD";
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    /** The provider has a self-service portal for this customer. */
    manageable: boolean;
  } | null;
  upgrade: { id: string; name: string } | null;
}

/** Micro-USD at list price. */
interface Window {
  spent: number;
  limit: number;
}

export async function accountSummary(
  userId: string,
  opts: { now?: number; store?: BillingStore | null; testPlan?: string | null; enabled?: boolean } = {},
): Promise<AccountSummary> {
  const now = opts.now ?? Date.now();
  const store = opts.store === undefined ? createSupabaseStore() : opts.store;
  const [ent, subs, grants] = await Promise.all([
    resolveEntitlements({ userId, testPlan: opts.testPlan, store, enabled: opts.enabled }),
    store ? store.subscriptionsFor(userId) : [],
    store ? store.grantsFor(userId) : [],
  ]);
  const plan = getPlan(ent.planId) ?? DEFAULT_PLAN;
  const hours = plan.allowance.burstWindowHours;
  const [period, burst] = await Promise.all([
    spendSince(userId, now - PERIOD_MS),
    spendSince(userId, now - hours * 3_600_000),
  ]);

  // The subscription to show: the live one, else the most recently updated, so
  // a lapsed customer still sees what happened to it.
  const sorted = [...subs].sort((a, b) => Date.parse(b.providerUpdatedAt) - Date.parse(a.providerUpdatedAt));
  const sub = sorted.find((s) => grantsAccess(s.status)) ?? sorted[0] ?? null;
  const granted = resolvePlan(subs, grants, (id) => getPlan(id)?.rank ?? -1, DEFAULT_PLAN.id, now);
  const up = ent.source === "open" ? null : nextPlan(plan.id);

  return {
    plan: {
      id: plan.id,
      name: plan.name,
      source: ent.source,
      until: granted.planId === plan.id ? (granted.until ?? null) : null,
    },
    usage: {
      period: { spent: period, limit: plan.allowance.periodMicroUsd },
      burst: { spent: burst, limit: plan.allowance.burstMicroUsd, hours },
    },
    subscription: sub && {
      provider: sub.provider,
      status: sub.status,
      interval: sub.interval,
      currency: sub.currency,
      currentPeriodEnd: sub.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      manageable: Boolean(sub.providerCustomerId),
    },
    upgrade: up ? { id: up.id, name: up.name } : null,
  };
}

/** Share of a limit used, 0 to 100, for a meter. */
export function percentUsed(spent: number, limit: number): number {
  if (limit <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((spent / limit) * 100)));
}
