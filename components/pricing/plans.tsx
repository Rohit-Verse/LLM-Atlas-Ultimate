"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { MenuLink } from "@/components/nav/app-link";
import { CheckoutButton, WaitlistForm } from "@/components/pricing/buy";
import { useLocalCurrency } from "@/components/pricing/use-local-currency";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { displayMonthly, formatPrice, PLANS, pricesConfirmed, usageMultiple, yearlySavingPercent, type BillingInterval, type Currency, type Plan } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

/** The four plans side by side, on the home page and on the page about prices. */
export function Plans({ checkout, heading }: { checkout: boolean; heading: React.ReactNode }) {
  const [currency, setCurrency] = useLocalCurrency("USD");
  const [interval, setInterval] = React.useState<BillingInterval>("month");
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="min-w-0 flex-[1_1_18rem]">{heading}</div>
        <div className="flex flex-wrap gap-2">
          <Segmented
            label="Paid"
            value={interval}
            onChange={setInterval}
            options={[
              { value: "month", label: "Monthly" },
              { value: "year", label: "Yearly" },
            ]}
          />
          <Segmented
            label="Currency"
            value={currency}
            onChange={setCurrency}
            options={[
              { value: "USD", label: "Dollars" },
              { value: "INR", label: "Rupees" },
            ]}
          />
        </div>
      </div>
      <div className="grid overflow-hidden rounded-[1.125rem] border border-border bg-surface max-lg:divide-y max-lg:divide-border sm:max-lg:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-border">
        {PLANS.map((p) => (
          <Column key={p.id} plan={p} currency={currency} interval={interval} checkout={checkout} />
        ))}
      </div>
      <PlanTerms />
    </>
  );
}

export function PlanTerms() {
  return (
    <p className="mt-3 text-sm text-muted-foreground">
      {pricesConfirmed ? "Taxes are not included. Usage starts again every 30 days." : "Paid plans open soon, and prices may still change. Leave your address and you get one email when they do."} What you ask on your own key is never counted.
    </p>
  );
}

/** What stands under a price. */
export function planNote(plan: Plan, currency: Currency, interval: BillingInterval): string {
  const price = plan.prices[currency];
  if (price.monthly === 0) return "No card needed";
  if (interval === "month") return `About ${usageMultiple(plan)} times the usage of Free`;
  const saving = yearlySavingPercent(price);
  return `${formatPrice(price.yearly, currency)} a year${saving > 0 ? `, ${saving}% less` : ""}`;
}

/** The way to a plan: free at once, paid as soon as it can be bought, and until then a list to be told. */
export function PlanAction({ plan, currency, interval, checkout }: { plan: Plan; currency: Currency; interval: BillingInterval; checkout: boolean }) {
  if (plan.prices[currency].monthly === 0)
    return (
      <Button asChild className="w-full">
        <MenuLink href="/chat">Start free</MenuLink>
      </Button>
    );
  if (checkout) return <CheckoutButton plan={plan} currency={currency} interval={interval} />;
  if (pricesConfirmed)
    return (
      <Button asChild variant={plan.featured ? "primary" : "secondary"} className="w-full">
        <MenuLink href={`/register?plan=${plan.id}&interval=${interval}&currency=${currency}`}>Choose {plan.name}</MenuLink>
      </Button>
    );
  return <WaitlistForm plan={plan} currency={currency} interval={interval} />;
}

function Column({ plan, currency, interval, checkout }: { plan: Plan; currency: Currency; interval: BillingInterval; checkout: boolean }) {
  const free = plan.prices[currency].monthly === 0;
  return (
    <div className={cn("flex flex-col px-[1.375rem] pb-7 pt-6", plan.featured && "bg-surface-2")}>
      <h3 className="text-base font-semibold">{plan.name}</h3>
      <p className="mt-0.5 min-h-10 text-sm text-soft">{plan.tagline}</p>
      <p className="mt-3">
        <span className="tnum font-display text-[2.375rem] leading-none">{formatPrice(free ? 0 : displayMonthly(plan, currency, interval), currency)}</span> <span className="text-sm text-muted-foreground">a month</span>
      </p>
      <p className="mb-4 mt-1.5 min-h-5 text-sm text-muted-foreground">{planNote(plan, currency, interval)}</p>
      <PlanAction plan={plan} currency={currency} interval={interval} checkout={checkout} />
      <ul className="mt-5 grid gap-2 text-soft">
        {plan.highlights.map((h) => (
          <li key={h} className="flex gap-2.5">
            <Check className="mt-1 size-4 shrink-0 text-accent" aria-hidden />
            <span className="text-pretty">{h}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
