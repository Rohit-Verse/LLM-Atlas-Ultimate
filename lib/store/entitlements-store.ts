"use client";

import * as React from "react";
import { create } from "zustand";
import {
  FREE_ENTITLEMENTS,
  OPEN_ENTITLEMENTS,
  TEST_PLAN_COOKIE,
  hasFeature,
  type Entitlements,
} from "@/lib/billing/entitlements";
import { pricingPageEnabled, type FeatureKey, type PlanId } from "@/lib/billing/plans";

/**
 * The browser's copy of the caller's entitlements.
 *
 * On a deployment that sells no plans it is `OPEN_ENTITLEMENTS` from the first
 * render and never fetches. Otherwise it starts as Free (fail closed: a paid
 * user sees a lock for a moment, a free user never sees a paid feature) and is
 * replaced by GET /api/v1/billing/entitlements once, on first use.
 *
 * Kept small and catalog-free: Learn, Compare, Chat and Code all read it.
 */

interface EntitlementsState {
  ent: Entitlements;
  loaded: boolean;
  load: (force?: boolean) => Promise<void>;
  /** Billing test mode: impersonate a plan, or pass null for the real one. */
  setTestPlan: (plan: PlanId | null) => Promise<void>;
}

const sells = pricingPageEnabled();
let inflight: Promise<void> | null = null;

export const useEntitlementsStore = create<EntitlementsState>()((set, get) => ({
  ent: sells ? FREE_ENTITLEMENTS : OPEN_ENTITLEMENTS,
  loaded: !sells,
  async load(force = false) {
    if (!sells || typeof window === "undefined") return;
    if (get().loaded && !force) return;
    if (inflight && !force) return inflight;
    inflight = (async () => {
      try {
        const res = await fetch("/api/v1/billing/entitlements", { cache: "no-store" });
        if (res.ok) set({ ent: (await res.json()) as Entitlements, loaded: true });
      } catch {
        // Offline or the route failed: stay on Free, try again next time.
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  },
  async setTestPlan(plan) {
    // The server honours this cookie only in billing test mode, so setting it
    // anywhere else changes nothing.
    document.cookie = plan
      ? `${TEST_PLAN_COOKIE}=${plan}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`
      : `${TEST_PLAN_COOKIE}=; path=/; max-age=0; samesite=lax`;
    await get().load(true);
  },
}));

/** Non-React read for engine code. Kicks off the first load if needed. */
export function currentEntitlements(): Entitlements {
  const s = useEntitlementsStore.getState();
  if (!s.loaded) void s.load();
  return s.ent;
}

/** Whether the caller's plan includes a feature, asked outside React. */
export const featureAllowed = (feature: FeatureKey): boolean => hasFeature(currentEntitlements(), feature);

/** The same question, answered live in a component. */
export function useFeature(feature: FeatureKey): boolean {
  return hasFeature(useEntitlements(), feature);
}

/**
 * How many Compare lanes this caller may run: the plan's allowance, never above
 * the product's hard ceiling. `loaded` says whether that is the real answer yet.
 */
export function useLaneCap(hardMax: number): { cap: number; loaded: boolean } {
  const ent = useEntitlements();
  const loaded = useEntitlementsStore((s) => s.loaded);
  return { cap: Math.max(1, Math.min(hardMax, ent.compareLanes)), loaded };
}

/** Reactive read for components. Loads on first mount. */
export function useEntitlements(): Entitlements {
  const ent = useEntitlementsStore((s) => s.ent);
  const load = useEntitlementsStore((s) => s.load);
  React.useEffect(() => {
    void load();
  }, [load]);
  return ent;
}
