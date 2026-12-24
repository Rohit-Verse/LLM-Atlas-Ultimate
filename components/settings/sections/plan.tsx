"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { AppLink } from "@/components/nav/app-link";
import { Group, Item, Lead, List, Row } from "@/components/settings/parts";
import { Left } from "@/components/settings/sections/keys";
import { Button } from "@/components/ui/button";
import { PLANS, pricingPageEnabled } from "@/lib/billing/plans";
import { useAuth } from "@/lib/hooks/use-auth";
import { bindingWindow, useQuota } from "@/lib/hooks/use-quota";
import { useEntitlements } from "@/lib/store/entitlements-store";
import { usePanels } from "@/lib/store/panels-store";

const TestPlanSwitcher = dynamic(() => import("@/components/billing/test-plan-switcher").then((m) => m.TestPlanSwitcher), { ssr: false });
const SyncDialog = dynamic(() => import("@/components/auth/sync-dialog").then((m) => m.SyncDialog), { ssr: false });

/** Which plan this is, how much of the shared free allowance is left, and where the work is kept. */
export function PlanSection() {
  const ent = useEntitlements();
  const plan = PLANS.find((p) => p.id === ent.planId);
  const sells = pricingPageEnabled();
  const { configured, email } = useAuth();
  const { lanes, loading } = useQuota();
  const close = usePanels((s) => s.closeSettings);
  const [signing, setSigning] = React.useState(false);
  const counted = lanes.flatMap((l) => bindingWindow(l) ?? []).length > 0;

  return (
    <>
      {sells && plan ? (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-display text-headline">{plan.name}</p>
            <p className="mt-1 max-w-[46ch] text-sm text-soft">{plan.tagline}</p>
          </div>
          <span className="flex gap-2">
            {email && (
              <Button asChild onClick={close}>
                <AppLink href="/account">What you have used</AppLink>
              </Button>
            )}
            <Button asChild variant="primary" onClick={close}>
              <AppLink href="/pricing">See plans</AppLink>
            </Button>
          </span>
        </div>
      ) : (
        <Lead>No plans are sold on this Atlas. Every feature is open to you.</Lead>
      )}
      <TestPlanSwitcher />

      <Group title="Free models">
        <p className="text-xs text-muted-foreground">{!loading && !counted ? "Nothing is counted right now." : "Shared by everybody who uses this Atlas. Your own keys do not count here."}</p>
        <div className="mt-2">
          <List>
            {lanes.map((l) => {
              const w = bindingWindow(l);
              return (
                w && (
                  <Item key={l.id} name={l.name} note={<Left window={w} />}>
                    <span className="h-1.5 w-28 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${w.limit > 0 ? (w.remaining / w.limit) * 100 : 0}%` }} />
                    </span>
                  </Item>
                )
              );
            })}
          </List>
        </div>
      </Group>

      <Group title="Where your work is kept">
        {configured ? (
          <Row label={email ? `In your account, ${email}` : "In this browser"} note={email ? "Your chats are the same on every device you sign in on." : "Sign in to have your chats on your other devices too."}>
            <Button size="sm" onClick={() => setSigning(true)}>
              {email ? "Change" : "Sign in"}
            </Button>
          </Row>
        ) : (
          <p className="py-2 text-sm text-soft">In this browser, on this computer. Clearing the browser&apos;s data for this site deletes it.</p>
        )}
      </Group>
      {signing && <SyncDialog open onOpenChange={setSigning} />}
    </>
  );
}
