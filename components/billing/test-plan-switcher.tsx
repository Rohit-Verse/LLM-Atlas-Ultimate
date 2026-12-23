"use client";

import * as React from "react";
import { FlaskConical } from "lucide-react";
import { PLANS, type PlanId } from "@/lib/billing/plans";
import { useEntitlements, useEntitlementsStore } from "@/lib/store/entitlements-store";

/**
 * Billing test mode: lets a developer impersonate any plan to check gating.
 *
 * Renders nothing unless the server reports test mode, which is on in
 * development and in production only with ATLAS_BILLING_TEST_MODE set. The
 * choice is a cookie the server honours only in that mode, so the same switch
 * drives both the browser's locks and the API's enforcement.
 */
export function TestPlanSwitcher() {
  const ent = useEntitlements();
  const setTestPlan = useEntitlementsStore((s) => s.setTestPlan);
  const [busy, setBusy] = React.useState(false);
  const id = React.useId();

  if (!ent.testMode) return null;

  const value = ent.source === "test" ? ent.planId : "";

  return (
    <div className="fixed bottom-20 right-3 z-40 lg:bottom-4 lg:right-4 flex items-center gap-2 rounded-xl border border-border bg-surface/95 py-1.5 pl-2.5 pr-1.5 text-xs shadow-float backdrop-blur">
      <FlaskConical className="size-3.5 text-muted-foreground" aria-hidden />
      <label htmlFor={id} className="text-muted-foreground">
        Billing test
      </label>
      <select
        id={id}
        value={value}
        disabled={busy}
        onChange={async (e) => {
          setBusy(true);
          await setTestPlan((e.target.value || null) as PlanId | null);
          setBusy(false);
        }}
        className="h-7 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <option value="">Real plan ({ent.source === "test" ? "off" : ent.planId})</option>
        {PLANS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
