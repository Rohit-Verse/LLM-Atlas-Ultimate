"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signInUrlFor } from "@/lib/auth/routes";
import type { BillingInterval, Currency, Plan } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

/**
 * Start the provider's hosted checkout. A signed-out visitor goes to sign-in
 * and comes back here; any other refusal is shown under the button.
 */
export function CheckoutButton({
  plan,
  currency,
  interval,
  className,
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
        {busy ? "Opening checkout…" : `Choose ${plan.name}`}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </>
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
  className,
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
      <p role="status" className={cn(className, "rounded-xl border border-border px-3 py-2.5 text-sm")}>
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
        <p id={`${inputId}-msg`} role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </form>
  );
}
