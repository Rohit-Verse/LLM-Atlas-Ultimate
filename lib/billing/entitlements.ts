import type { FlagId } from "@/lib/flags";
import {
  DEFAULT_PLAN,
  PLANS,
  getPlan,
  type FeatureKey,
  type ModelTier,
  type Plan,
  type PlanId,
  type Vertical,
} from "./plans";

/**
 * What the current visitor may use, derived from their plan.
 *
 * Isomorphic and dependency-light on purpose: the server resolves it (see
 * entitlements-server.ts), the API hands it to the browser, and the flags store
 * reads it on every `useFlag`, which sits in the workspace shell.
 *
 * Gating only exists on a deployment that sells plans. A self-hosted install
 * (pricing page off) resolves to `OPEN_ENTITLEMENTS`, where everything is
 * allowed, so turning billing on can never take a feature away from someone
 * running Atlas for themselves.
 */

export type EntitlementSource =
  /** No plans are sold here: everything is open. */
  | "open"
  /** Signed out, or signed in with no paid plan. */
  | "default"
  | "subscription"
  | "grant"
  /** A developer picked this plan with the billing test-mode switcher. */
  | "test";

export interface Entitlements {
  planId: PlanId;
  source: EntitlementSource;
  /** Whether this deployment lets a developer switch plans to test gating. */
  testMode: boolean;
  features: FeatureKey[];
  verticals: Vertical[];
  modelTiers: ModelTier[];
  compareLanes: number;
}

export function entitlementsFor(plan: Plan, source: EntitlementSource, testMode = false): Entitlements {
  return {
    planId: plan.id,
    source,
    testMode,
    features: [...plan.features],
    verticals: [...plan.verticals],
    modelTiers: [...plan.modelTiers],
    compareLanes: plan.allowance.compareLanes,
  };
}

const TOP_PLAN = [...PLANS].sort((a, b) => b.rank - a.rank)[0];

/** Everything allowed: the answer on a deployment that sells no plans. */
export const OPEN_ENTITLEMENTS: Entitlements = entitlementsFor(TOP_PLAN, "open");

/** The signed-out / unpaid answer on a deployment that does sell plans. */
export const FREE_ENTITLEMENTS: Entitlements = entitlementsFor(DEFAULT_PLAN, "default");

export function hasFeature(e: Entitlements, feature: FeatureKey): boolean {
  return e.source === "open" || e.features.includes(feature);
}

/**
 * Lab flags whose capability is sold as a plan feature. A flag listed here is
 * on only when the user switched it on AND their plan includes the feature.
 * Flags not listed are unaffected by plans.
 */
export const FLAG_FEATURE: Partial<Record<FlagId, FeatureKey>> = {
  deepResearch: "deepResearch",
  chatSubagents: "chatSubagents",
  artifactsFileGen: "artifactsFileGen",
  taskLoop: "taskLoop",
  longContext: "longContext",
};

export function flagAllowed(e: Entitlements, flag: FlagId): boolean {
  const feature = FLAG_FEATURE[flag];
  return feature ? hasFeature(e, feature) : true;
}

/** The cheapest plan that includes a feature: what an upgrade prompt names. */
export function lowestPlanWith(feature: FeatureKey): Plan {
  const sorted = [...PLANS].sort((a, b) => a.rank - b.rank);
  return sorted.find((p) => p.features.includes(feature)) ?? TOP_PLAN;
}

/** The cheapest plan allowing at least `lanes` Compare lanes. */
export function lowestPlanWithLanes(lanes: number): Plan {
  const sorted = [...PLANS].sort((a, b) => a.rank - b.rank);
  return sorted.find((p) => p.allowance.compareLanes >= lanes) ?? TOP_PLAN;
}

// ── Billing test mode ────────────────────────────────────────────────────────

/** Cookie holding the plan a developer is impersonating. Ignored outside test mode. */
export const TEST_PLAN_COOKIE = "atlas-test-plan";

/**
 * Whether a developer may impersonate any plan on this deployment.
 *
 * On in development. In production only when ATLAS_BILLING_TEST_MODE is set,
 * for a staging deployment; never implied, because on a live site it would
 * hand out paid features to anyone who sets a cookie.
 */
export function billingTestModeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.ATLAS_BILLING_TEST_MODE?.trim().toLowerCase();
  if (v === "0" || v === "false" || v === "off") return false;
  if (v === "1" || v === "true" || v === "on" || v === "yes") return true;
  return env.NODE_ENV !== "production";
}

/** A test-plan cookie value, if it names a real plan. */
export function parseTestPlan(raw: string | null | undefined): Plan | undefined {
  return raw ? getPlan(raw.trim()) : undefined;
}
