import { getSupabaseServer } from "@/lib/supabase/server";
import { getPlan, pricingPageEnabled, type BillingInterval, type Currency } from "./plans";

/**
 * The paid-plan waitlist (migration 0018).
 *
 * The pricing page says "Join the waitlist and we'll email you when they
 * launch" while prices are unconfirmed. Before this module the button led to a
 * generic sign-up form and nothing recorded the request, so the promise had
 * nothing behind it. Now each signup is one row per email, upserted so asking
 * again about another plan just updates the row.
 *
 * The request logic is a plain function over an injectable store so it is
 * tested without a database; the route only wires it to HTTP.
 */

export interface WaitlistEntry {
  email: string;
  planId: string;
  interval: BillingInterval;
  currency: Currency;
}

export interface WaitlistStore {
  add(entry: WaitlistEntry): Promise<void>;
}

export type WaitlistResult =
  | { status: 200; body: { ok: true } }
  | { status: 400 | 404 | 503; body: { error: string } };

// Deliberately loose: one @, something on each side, a dot in the domain.
// The launch email is the real verification; this only catches typos.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseWaitlistEntry(raw: unknown): { ok: true; entry: WaitlistEntry } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Expected a JSON object" };
  const b = raw as Record<string, unknown>;

  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL.test(email)) return { ok: false, error: "Enter a valid email address" };

  const plan = typeof b.planId === "string" ? getPlan(b.planId) : undefined;
  // The free plan needs no waitlist: it is open now.
  if (!plan || plan.prices.USD.monthly === 0) return { ok: false, error: "Unknown paid plan" };

  const interval: BillingInterval = b.interval === "year" ? "year" : "month";
  const currency: Currency = b.currency === "INR" ? "INR" : "USD";
  return { ok: true, entry: { email, planId: plan.id, interval, currency } };
}

/** Handle one waitlist signup. Never throws. */
export async function joinWaitlist(
  raw: unknown,
  store: WaitlistStore | null,
  opts: { enabled?: boolean } = {},
): Promise<WaitlistResult> {
  // The waitlist belongs to the pricing page; without one there is nothing to join.
  if (!(opts.enabled ?? pricingPageEnabled())) return { status: 404, body: { error: "Not found" } };

  const parsed = parseWaitlistEntry(raw);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error } };

  if (!store) return { status: 503, body: { error: "The waitlist isn't available on this deployment yet." } };
  try {
    await store.add(parsed.entry);
    return { status: 200, body: { ok: true } };
  } catch {
    return { status: 503, body: { error: "Couldn't save that just now. Please try again." } };
  }
}

/** Supabase-backed store (service role). Null when the server key isn't configured. */
export function createSupabaseWaitlistStore(): WaitlistStore | null {
  const db = getSupabaseServer();
  if (!db) return null;
  return {
    async add(e) {
      const { error } = await db.from("billing_waitlist").upsert(
        { email: e.email, plan_id: e.planId, billing_interval: e.interval, currency: e.currency },
        { onConflict: "email" },
      );
      if (error) throw new Error(error.message);
    },
  };
}

export function createMemoryWaitlistStore(): WaitlistStore & { rows: Map<string, WaitlistEntry> } {
  const rows = new Map<string, WaitlistEntry>();
  return {
    rows,
    async add(e) {
      rows.set(e.email, e);
    },
  };
}
