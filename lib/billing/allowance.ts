import { spendSince } from "./ledger";
import type { Plan } from "./plans";

/**
 * Plan allowances, enforced: may this signed-in user start another call on
 * Atlas's keys?
 *
 * Two windows, both rolling and both read from the usage ledger (BYOK calls
 * are never counted):
 *
 *   * the burst window (plan.allowance.burstWindowHours, 5h on every plan),
 *     so one afternoon cannot spend a month; and
 *   * the period, a rolling 30 days. Rolling rather than tied to the
 *     subscription's renewal date, so Free users (who have no renewal date)
 *     and paid users are measured the same way.
 *
 * The check runs before a call, against spend already recorded, so a single
 * call can overshoot by its own cost. That is the intended trade: pricing a
 * call before it runs would need the output length up front.
 */

const DAY = 86_400_000;
export const PERIOD_MS = 30 * DAY;

export type AllowanceDecision =
  | { ok: true }
  | { ok: false; scope: "burst" | "period"; retryAfterMs: number; spentMicroUsd: number; limitMicroUsd: number };

export async function checkAllowance(
  userId: string,
  plan: Plan,
  opts: { now?: number; spend?: (userId: string, since: number) => Promise<number> } = {},
): Promise<AllowanceDecision> {
  const now = opts.now ?? Date.now();
  const spend = opts.spend ?? spendSince;
  const a = plan.allowance;
  const burstMs = a.burstWindowHours * 3_600_000;

  const [burst, period] = await Promise.all([spend(userId, now - burstMs), spend(userId, now - PERIOD_MS)]);

  if (period >= a.periodMicroUsd) {
    // The oldest spend leaves the window gradually; a day is an honest, simple estimate.
    return { ok: false, scope: "period", retryAfterMs: DAY, spentMicroUsd: period, limitMicroUsd: a.periodMicroUsd };
  }
  if (burst >= a.burstMicroUsd) {
    return { ok: false, scope: "burst", retryAfterMs: burstMs, spentMicroUsd: burst, limitMicroUsd: a.burstMicroUsd };
  }
  return { ok: true };
}

/** What the user is told when an allowance runs out. */
export function allowanceMessage(d: Extract<AllowanceDecision, { ok: false }>, plan: Plan): string {
  const when = d.scope === "burst" ? `in about ${Math.round(d.retryAfterMs / 3_600_000)} hours` : "over the coming days";
  return (
    `You've used your ${plan.name} plan's ${d.scope === "burst" ? "short-term" : "monthly"} usage on Atlas's keys. ` +
    `It refills ${when}. Add your own API key to keep going now, or upgrade for a larger allowance.`
  );
}
