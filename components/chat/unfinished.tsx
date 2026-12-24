"use client";

/** A reply that has no end: what stopped it, and the way on. */

import * as React from "react";
import { CircleAlert, CirclePause } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Unfinished({
  bad,
  wanted,
  children,
  actions = [],
}: {
  /** It failed, rather than stopped. */
  bad?: boolean;
  /** The person did it, so nothing is wrong. */
  wanted?: boolean;
  children: React.ReactNode;
  /** The first is the one to press. */
  actions?: { label: string; onClick: () => void; disabled?: boolean }[];
}) {
  const Icon = bad ? CircleAlert : CirclePause;
  return (
    <div role={bad ? "alert" : undefined} className="my-3 flex flex-wrap items-start gap-x-3 gap-y-2 text-sm">
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
        <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", bad ? "text-danger" : wanted ? "text-muted-foreground" : "text-warning")} />
        {/* What a provider sends back can be any length. */}
        <p className="max-h-60 min-w-0 overflow-y-auto whitespace-pre-wrap break-words text-soft">{children}</p>
      </div>
      {actions.length > 0 && (
        <div className="flex shrink-0 gap-2">
          {actions.map((a, i) => (
            <Button key={a.label} size="sm" variant={i === 0 ? "outline" : "ghost"} onClick={a.onClick} disabled={a.disabled}>
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Stopped before the first word: by the person, or because the page closed. */
export function NothingWritten({ onRetry, disabled }: { onRetry?: () => void; disabled?: boolean }) {
  return <Unfinished actions={onRetry ? [{ label: "Try again", onClick: onRetry, disabled }] : []}>This stopped before anything was written.</Unfinished>;
}

/** Stops where asking the same model for the same thing again would end the same way. */
const NO_USE = new Set(["looping", "no-progress", "stalled"]);

/** Whether a build that stopped at a limit is worth carrying on, and whether the limit is the person's to raise. */
export const stoppedAt = (reason: string) => ({ canCarryOn: !NO_USE.has(reason), isLimit: reason === "cost" || reason === "time" });
