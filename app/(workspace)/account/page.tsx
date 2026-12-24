import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AppLink as Link } from "@/components/nav/app-link";
import { ManageBillingButton } from "@/components/account/manage-billing-button";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { requireUser } from "@/lib/auth/session";
import { accountSummary, percentUsed, type AccountSummary } from "@/lib/billing/account";
import { TEST_PLAN_COOKIE } from "@/lib/billing/entitlements";

export const metadata: Metadata = { title: "Plan and usage" };
export const dynamic = "force-dynamic";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** One sentence on what happens to this plan next. */
function planLine({ plan, subscription: sub }: AccountSummary): string {
  if (plan.source === "open") return "No plans are sold on this Atlas, so every feature is open to you.";
  if (plan.source === "test") return "Billing test mode: this plan is simulated and nothing is charged.";
  if (sub?.status === "past_due") return "Your last payment didn't go through. Update your payment method to keep your plan.";
  if (sub?.currentPeriodEnd && plan.source === "subscription") {
    return sub.cancelAtPeriodEnd || sub.status === "canceled"
      ? `Ends on ${day(sub.currentPeriodEnd)}. You keep ${plan.name} until then.`
      : `Renews on ${day(sub.currentPeriodEnd)}, billed ${sub.interval === "year" ? "yearly" : "monthly"} in ${sub.currency}.`;
  }
  if (plan.source === "grant") return plan.until ? `Granted until ${day(plan.until)}.` : "Granted by an administrator.";
  return "Upgrade any time for more usage and the premium models.";
}

function Meter({ title, percent, note }: { title: string; percent: number; note: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span>{title}</span>
        <span className="tabular-nums text-muted-foreground">{percent}% used</span>
      </div>
      <Progress value={percent / 100} tone="budget" className="mt-2" label={`${title}, share used`} />
      <p className="mt-1.5 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const user = await requireUser("/account");
  const [{ checkout }, jar] = await Promise.all([searchParams, cookies()]);
  const s = await accountSummary(user.id, { testPlan: jar.get(TEST_PLAN_COOKIE)?.value });
  const { period, burst } = s.usage;

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Plan and usage</h1>
      {user.email && <p className="mt-1.5 text-sm text-muted-foreground">Signed in as {user.email}</p>}

      {checkout === "success" && (
        <p role="status" className="mt-6 rounded-xl border border-success/30 bg-success/10 p-3.5 text-sm">
          Your payment went through. Your plan updates here once the payment provider confirms it, usually within a
          minute.
        </p>
      )}

      <section className="mt-10 border-t border-border pt-6">
        <h2 className="text-lg font-medium">{s.plan.source === "open" ? "Everything included" : `${s.plan.name} plan`}</h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{planLine(s)}</p>
        <div className="mt-4 flex flex-wrap gap-3 empty:hidden">
          {s.upgrade && (
            <Button asChild variant={s.subscription ? "outline" : "primary"}>
              <Link href="/pricing">See {s.upgrade.name} and other plans</Link>
            </Button>
          )}
          {s.subscription?.manageable && <ManageBillingButton />}
        </div>
      </section>

      <section className="mt-10 border-t border-border pt-6">
        <h2 className="text-lg font-medium">Usage</h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Calls on Atlas&apos;s keys count toward your plan. Calls on your own API keys never do.
        </p>
        <div className="mt-6 space-y-6">
          <Meter
            title="Last 30 days"
            percent={percentUsed(period.spent, period.limit)}
            note="A rolling window: each day's use drops off 30 days later."
          />
          <Meter
            title={`Last ${burst.hours} hours`}
            percent={percentUsed(burst.spent, burst.limit)}
            note="Keeps one busy afternoon from using up the month."
          />
        </div>
      </section>
    </div>
  );
}
