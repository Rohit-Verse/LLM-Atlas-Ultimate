"use client";

import { AppLink as Link } from "@/components/nav/app-link";
import { Lock } from "lucide-react";
import type { Plan } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

/**
 * The one way a locked feature says so: a small link naming the cheapest plan
 * that unlocks it, pointing at the pricing table. Quiet by design; it sits
 * next to a disabled control and should read as information, not an ad.
 */
export function PlanLock({ plan, className, label }: { plan: Plan; className?: string; label?: string }) {
  return (
    <Link
      href="/pricing"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground",
        className,
      )}
      title={`Included with ${plan.name} and above`}
    >
      <Lock className="size-3" aria-hidden />
      {label ?? plan.name}
    </Link>
  );
}
