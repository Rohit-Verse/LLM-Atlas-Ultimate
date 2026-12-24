"use client";

import * as React from "react";
import { AppLink as Link } from "@/components/nav/app-link";
import { Check, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  PLANS,
  displayMonthly,
  formatPrice,
  planAllowsFeature,
  planAllowsVertical,
  usageMultiple,
  yearlySavingPercent,
  type BillingInterval,
  type Currency,
  type FeatureKey,
  type Plan,
  type Vertical,
} from "@/lib/billing/plans";
import { cn } from "@/lib/utils";
import { signInUrlFor } from "@/lib/auth/routes";
import { useLocalCurrency } from "./use-local-currency";

const VERTICAL_LABELS: Record<Vertical, string> = {
  learn: "Learn",
  research: "Research",
  develop: "Develop",
  create: "Create",
  agents: "Agents",
};

const FEATURE_LABELS: Record<FeatureKey, string> = {
  cloudSync: "Sync across devices",
  learnCertificates: "Verifiable certificates",
  deepResearch: "Deep research reports",
  chatSubagents: "Parallel subagents",
  artifactsFileGen: "File generation (docs, slides, sheets)",
  taskLoop: "Code agent task loop",
  longContext: "Long-context sessions",
  priorityRouting: "Priority routing",
};

export function Toggle<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-border bg-surface-2/60 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
            value === o.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Start the provider's hosted checkout. A signed-out visitor goes to sign-in
 * and comes back here; any other refusal is shown under the button.
 */
export function CheckoutButton({
  plan,
  currency,
  interval,
  className = "mt-6",
}: {
  plan: Plan;
  currency: Currency;
  interval: BillingInterval;
  className?: string;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: plan.id, interval, currency }),
      });
      const data = (await res.json().catch(() => null)) as { url?: string; error?: string; code?: string } | null;
      if (res.ok && data?.url) {
        window.location.assign(data.url);
        return;
      }
      if (res.status === 401) {
        window.location.assign(signInUrlFor("/pricing"));
        return;
      }
      setError(data?.error ?? `Checkout failed (${res.status}).`);
    } catch {
      setError("Couldn't reach Atlas. Check your connection and try again.");
    }
    setBusy(false);
  }

  return (
    <>
      <Button
        variant={plan.featured ? "primary" : "outline"}
        className={cn(className, "w-full")}
        onClick={go}
        disabled={busy}
      >
        {busy ? "Opening checkout…" : `Get ${plan.name}`}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </>
  );
}

function PlanCard({
  plan,
  currency,
  interval,
  confirmed,
  checkout,
}: {
  plan: Plan;
  currency: Currency;
  interval: BillingInterval;
  confirmed: boolean;
  checkout: boolean;
}) {
  const free = plan.prices[currency].monthly === 0;
  const perMonth = displayMonthly(plan, currency, interval);
  const saving = yearlySavingPercent(plan.prices[currency]);
  const multiple = usageMultiple(plan);

  return (
    <div
      className={cn(
        "relative flex flex-col rounded-2xl border bg-surface p-6",
        plan.featured ? "border-action/50 shadow-float" : "border-border",
      )}
    >
      {plan.featured && (
        <Badge variant="primary" className="absolute -top-3 left-6">
          Most popular
        </Badge>
      )}
      <h3 className="font-display text-xl font-semibold">{plan.name}</h3>
      <p className="mt-1 min-h-[2.5rem] text-sm text-muted-foreground">{plan.tagline}</p>

      <div className="mt-5 flex items-baseline gap-1">
        <span className="font-display text-4xl font-semibold tabular-nums">
          {free ? formatPrice(0, currency) : formatPrice(perMonth, currency)}
        </span>
        <span className="text-sm text-muted-foreground">/ month</span>
      </div>
      <p className="mt-1 h-5 text-xs text-muted-foreground">
        {free
          ? "No card needed"
          : interval === "year"
            ? `${formatPrice(plan.prices[currency].yearly, currency)} billed yearly${saving > 0 ? `, save ${saving}%` : ""}`
            : "Billed monthly"}
      </p>
      {!free && multiple > 1 && (
        <p className="mt-2 text-xs font-medium text-action">About {multiple}x Free usage</p>
      )}

      {checkout && !free ? (
        <CheckoutButton plan={plan} currency={currency} interval={interval} />
      ) : free || confirmed ? (
        <Button asChild variant={plan.featured ? "primary" : "outline"} className="mt-6 w-full">
          <Link href={free ? "/register" : `/register?plan=${plan.id}&interval=${interval}&currency=${currency}`}>
            {free ? "Start free" : `Get ${plan.name}`}
          </Link>
        </Button>
      ) : (
        <WaitlistForm plan={plan} interval={interval} currency={currency} />
      )}

      <ul className="mt-6 space-y-2.5 text-sm">
        {plan.highlights.map((h) => (
          <li key={h} className="flex gap-2">
            <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            <span>{h}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Join the waitlist" for a paid plan while prices are unconfirmed. Opens an
 * email field in place, and records the signup through
 * /api/v1/billing/waitlist so the page's "we'll email you" is actually kept.
 */
export function WaitlistForm({
  plan,
  interval,
  currency,
  className = "mt-6",
}: {
  plan: Plan;
  interval: BillingInterval;
  currency: Currency;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [state, setState] = React.useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = React.useState("");
  const inputId = React.useId();
  const variant = plan.featured ? "primary" : "outline";

  if (state === "done") {
    return (
      <p role="status" className={cn(className, "rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-sm")}>
        You&apos;re on the {plan.name} list. We&apos;ll email {email} when it opens.
      </p>
    );
  }

  if (!open) {
    return (
      <Button variant={variant} className={cn(className, "w-full")} onClick={() => setOpen(true)}>
        Join the waitlist
      </Button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    setMessage("");
    try {
      const res = await fetch("/api/v1/billing/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, planId: plan.id, interval, currency }),
      });
      if (res.ok) {
        setState("done");
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      setMessage(body?.error ?? "Couldn't join the waitlist. Please try again.");
    } catch {
      setMessage("You appear to be offline. Please try again.");
    }
    setState("error");
  }

  return (
    <form onSubmit={submit} className={cn(className, "space-y-2")} noValidate>
      <label htmlFor={inputId} className="sr-only">
        Email for the {plan.name} waitlist
      </label>
      <Input
        id={inputId}
        type="email"
        autoComplete="email"
        required
        autoFocus
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-invalid={state === "error" || undefined}
        aria-describedby={message ? `${inputId}-msg` : undefined}
      />
      <Button type="submit" variant={variant} className="w-full" disabled={state === "sending" || !email.trim()}>
        {state === "sending" ? "Joining…" : `Notify me about ${plan.name}`}
      </Button>
      {message && (
        <p id={`${inputId}-msg`} role="alert" className="text-xs text-danger">
          {message}
        </p>
      )}
    </form>
  );
}

function Cell({ on }: { on: boolean }) {
  // role="img" is what makes screen readers announce an SVG's aria-label;
  // without it the comparison table reads as a grid of empty cells.
  return on ? (
    <Check role="img" className="mx-auto size-4 text-success" aria-label="Included" />
  ) : (
    <Minus role="img" className="mx-auto size-4 text-muted-foreground/50" aria-label="Not included" />
  );
}

export function PricingTable({
  confirmed,
  checkout = false,
  defaultCurrency = "USD",
}: {
  confirmed: boolean;
  /** Paid buttons start a real checkout (server says checkout is live). */
  checkout?: boolean;
  defaultCurrency?: Currency;
}) {
  const [currency, setCurrency] = useLocalCurrency(defaultCurrency);
  const [interval, setInterval] = React.useState<BillingInterval>("month");

  const verticals = Object.keys(VERTICAL_LABELS) as Vertical[];
  const features = Object.keys(FEATURE_LABELS) as FeatureKey[];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-center gap-3">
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
            { value: "USD", label: "USD $" },
            { value: "INR", label: "INR ₹" },
          ]}
        />
      </div>

      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {PLANS.map((p) => (
          <PlanCard key={p.id} plan={p} currency={currency} interval={interval} confirmed={confirmed} checkout={checkout} />
        ))}
      </div>

      <div className="mt-16 overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <caption className="sr-only">What each plan includes</caption>
          <thead className="bg-surface-2/60">
            <tr>
              <th scope="col" className="px-4 py-3 text-left font-medium">
                Compare plans
              </th>
              {PLANS.map((p) => (
                <th key={p.id} scope="col" className="px-4 py-3 text-center font-medium">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {verticals.map((v) => (
              <tr key={v}>
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  {VERTICAL_LABELS[v]} workspace
                </th>
                {PLANS.map((p) => (
                  <td key={p.id} className="px-4 py-2.5">
                    <Cell on={planAllowsVertical(p, v)} />
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-4 py-2.5 text-left font-normal">
                Models on Atlas&apos;s keys
              </th>
              {PLANS.map((p) => (
                <td key={p.id} className="px-4 py-2.5 text-center capitalize text-muted-foreground">
                  {p.modelTiers[p.modelTiers.length - 1]}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="px-4 py-2.5 text-left font-normal">
                Models per Compare run
              </th>
              {PLANS.map((p) => (
                <td key={p.id} className="px-4 py-2.5 text-center tabular-nums text-muted-foreground">
                  {p.allowance.compareLanes}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="px-4 py-2.5 text-left font-normal">
                Bring your own API key
              </th>
              {PLANS.map((p) => (
                <td key={p.id} className="px-4 py-2.5">
                  <Cell on={p.byok} />
                </td>
              ))}
            </tr>
            {features.map((f) => (
              <tr key={f}>
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  {FEATURE_LABELS[f]}
                </th>
                {PLANS.map((p) => (
                  <td key={p.id} className="px-4 py-2.5">
                    <Cell on={planAllowsFeature(p, f)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
