"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, Check } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/motion/reveal";
import { CheckoutButton, Toggle, WaitlistForm } from "@/components/pricing/pricing-table";
import { useLocalCurrency } from "@/components/pricing/use-local-currency";
import {
  PLANS,
  displayMonthly,
  formatPrice,
  pricesConfirmed,
  usageMultiple,
  yearlySavingPercent,
  type BillingInterval,
  type Currency,
  type Plan,
} from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

/**
 * The pricing section on the landing page.
 *
 * One panel, not four interchangeable cards. Each plan is a column, and the
 * thing that actually differs between them, how much model usage runs on
 * Atlas's keys, is drawn as a bar rising off a shared baseline in the
 * elevation ramp. That is data on the ramp, which is what the ramp is for:
 * Free sits at the shelf, Max near the ridge, and the heights are the real
 * multiples from lib/billing/plans.ts, so the profile cannot promise more than
 * the plans do.
 *
 * The full feature matrix lives on /pricing; this section carries the four
 * reasons someone upgrades and gets out of the way.
 */

const BAND: Record<Plan["id"], string> = {
  free: "bg-elev-1",
  starter: "bg-elev-2",
  pro: "bg-elev-3",
  max: "bg-elev-4",
};

const EASE = [0.16, 1, 0.3, 1] as const;

/** Bar height as a share of the tallest plan, floored so Free is still visible. */
function share(plan: Plan, tallest: number): number {
  const m = Math.max(usageMultiple(plan), 1);
  return Math.max(m / tallest, 0.06);
}

function Price({ plan, currency, interval }: { plan: Plan; currency: Currency; interval: BillingInterval }) {
  const free = plan.prices[currency].monthly === 0;
  const value = formatPrice(free ? 0 : displayMonthly(plan, currency, interval), currency);
  const saving = yearlySavingPercent(plan.prices[currency]);

  return (
    <div>
      <div className="flex items-baseline gap-1.5">
        <span className="relative inline-grid font-display text-5xl font-semibold tabular-nums tracking-tight">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={value}
              initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -8, filter: "blur(4px)" }}
              transition={{ duration: 0.28, ease: EASE }}
            >
              {value}
            </motion.span>
          </AnimatePresence>
        </span>
        <span className="text-sm text-muted-foreground">/mo</span>
      </div>
      <p className="mt-1.5 min-h-[1.25rem] text-xs text-muted-foreground">
        {free
          ? "Free for good. No card."
          : interval === "year"
            ? `${formatPrice(plan.prices[currency].yearly, currency)} a year${saving > 0 ? ` · ${saving}% off` : ""}`
            : "Billed monthly, cancel anytime"}
      </p>
    </div>
  );
}

function Profile({ plan, tallest, index }: { plan: Plan; tallest: number; index: number }) {
  const reduce = useReducedMotion();
  const h = share(plan, tallest);
  const multiple = usageMultiple(plan);
  const label = plan.id === "free" ? "Base allowance" : `${multiple}× Free`;

  return (
    <div className="mt-8" aria-label={`Usage on Atlas's keys: ${plan.id === "free" ? "the base allowance" : `about ${multiple} times Free`}`} role="img">
      {/* lg+: a slim column rising off a baseline shared by all four plans */}
      <div className="relative hidden h-24 border-b border-border lg:block">
        <motion.div
          className={cn("absolute bottom-0 left-0 w-2.5 origin-bottom rounded-t-full", BAND[plan.id])}
          style={{ height: `${h * 100}%` }}
          initial={reduce ? false : { scaleY: 0.04 }}
          whileInView={{ scaleY: 1 }}
          viewport={{ once: true, margin: "-80px" }}
          transition={{ duration: 0.9, ease: EASE, delay: 0.12 * index }}
        />
        <span
          className="absolute left-5 translate-y-1/2 whitespace-nowrap font-mono text-2xs tabular-nums text-muted-foreground"
          style={{ bottom: `${h * 100}%` }}
        >
          <span className="mr-2 inline-block h-px w-3 bg-border-strong align-middle" aria-hidden />
          {label}
        </span>
      </div>
      {/* below lg: the same figure laid flat */}
      <div className="lg:hidden">
        <div className="flex items-baseline justify-between font-mono text-2xs tabular-nums text-muted-foreground">
          <span>Usage</span>
          <span>{label}</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className={cn("h-full rounded-full", BAND[plan.id])} style={{ width: `${h * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

function PlanColumn({
  plan,
  currency,
  interval,
  tallest,
  index,
  checkout,
}: {
  plan: Plan;
  currency: Currency;
  interval: BillingInterval;
  tallest: number;
  index: number;
  checkout: boolean;
}) {
  const free = plan.prices.USD.monthly === 0;
  // "Everything in X" restates the column to the left, which the layout
  // already says; the landing view keeps only what each plan adds.
  const adds = plan.highlights.filter((h) => !h.startsWith("Everything in")).slice(0, 4);

  return (
    <div
      className={cn(
        "flex flex-col p-6 sm:p-7",
        plan.featured && "bg-surface-2/50",
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-2xl font-semibold tracking-tight">{plan.name}</h3>
        {plan.featured && (
          <span className="text-2xs font-medium uppercase tracking-legend text-action">Recommended</span>
        )}
      </div>
      <p className="mt-1.5 min-h-[2.5rem] text-sm text-muted-foreground">{plan.tagline}</p>

      <div className="mt-6">
        <Price plan={plan} currency={currency} interval={interval} />
      </div>

      <Profile plan={plan} tallest={tallest} index={index} />

      <ul className="mt-7 space-y-2.5 text-sm">
        {adds.map((h) => (
          <li key={h} className="flex gap-2.5">
            <Check className="mt-0.5 size-4 shrink-0 text-foreground/45" aria-hidden />
            <span className="text-pretty">{h}</span>
          </li>
        ))}
      </ul>

      <div className="mt-auto pt-8">
        {free ? (
          <Button asChild variant="outline" className="w-full">
            <AppLink href="/chat">Open the workspace</AppLink>
          </Button>
        ) : checkout ? (
          <CheckoutButton plan={plan} currency={currency} interval={interval} className="" />
        ) : pricesConfirmed ? (
          <Button asChild variant={plan.featured ? "primary" : "outline"} className="w-full">
            <Link href={`/register?plan=${plan.id}&interval=${interval}&currency=${currency}`}>Get {plan.name}</Link>
          </Button>
        ) : (
          <WaitlistForm plan={plan} interval={interval} currency={currency} className="" />
        )}
      </div>
    </div>
  );
}

export function Pricing({ checkout = false }: { checkout?: boolean }) {
  const [currency, setCurrency] = useLocalCurrency("USD");
  const [interval, setInterval] = React.useState<BillingInterval>("month");
  const tallest = Math.max(...PLANS.map((p) => usageMultiple(p)), 1);

  return (
    <section id="pricing" className="relative scroll-mt-20 border-t border-border">
      <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6 sm:py-28">
        <Reveal className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-xl">
            <h2 className="text-balance font-display text-3xl font-semibold tracking-tight sm:text-5xl">
              Start free. Climb when <span className="italic">the work does.</span>
            </h2>
            <p className="mt-5 text-pretty text-muted-foreground">
              Every plan opens the whole catalog and every Learn track. Paid plans add usage on Atlas&apos;s
              keys, the premium models and the agent tooling. Your own API key works on every plan and never
              counts against an allowance.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 lg:justify-end">
            <Toggle
              label="Billing interval"
              value={interval}
              onChange={setInterval}
              options={[
                { value: "month", label: "Monthly" },
                { value: "year", label: "Yearly" },
              ]}
            />
            <Toggle
              label="Currency"
              value={currency}
              onChange={setCurrency}
              options={[
                { value: "USD", label: "USD" },
                { value: "INR", label: "INR" },
              ]}
            />
          </div>
        </Reveal>

        <Reveal delay={0.08} y={24} className="mt-12">
          <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface/40 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            {PLANS.map((p, i) => (
              <PlanColumn key={p.id} plan={p} currency={currency} interval={interval} tallest={tallest} index={i} checkout={checkout} />
            ))}
          </div>
        </Reveal>

        <div className="mt-6 flex flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>
            {pricesConfirmed
              ? "Prices exclude applicable taxes. Allowances reset each billing period."
              : "Paid plans open soon. Join a waitlist and we'll email you once, at launch."}
          </p>
          <Link
            href="/pricing"
            className="group inline-flex items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline"
          >
            Compare every feature
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
