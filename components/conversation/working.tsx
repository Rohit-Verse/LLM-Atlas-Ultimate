"use client";

import * as React from "react";
import { AtlasMarkLoading } from "@/components/brand/logo";
import { duration } from "@/lib/conversation/steps";

/** Now, once a second while `on`. */
export function useNow(on: boolean): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/**
 * The last line of a reply still being made: that it is alive, what it is
 * waiting for when it is waiting, and for how long it has been going.
 *
 * What it is *doing* is the step line above it, so this does not repeat it.
 */
export function Working({
  startedAt,
  waiting,
  label,
  extra,
}: {
  startedAt: number | null;
  /** Held up by something: "The model is busy". `until` counts down to the next try. */
  waiting?: { text: string; until?: number } | null;
  /** Said when no step is on screen to say it: "Thinking". */
  label?: string;
  /** E.g. "12k tokens". */
  extra?: string;
}) {
  const now = useNow(true);
  const left = waiting?.until ? Math.ceil((waiting.until - now) / 1000) : 0;
  const parts = [startedAt && now - startedAt >= 2_000 ? duration(now - startedAt) : null, extra].filter(Boolean);
  return (
    <div role="status" className="mt-2 flex min-h-7 items-center gap-2 text-sm text-muted-foreground">
      <AtlasMarkLoading size={18} className="shrink-0" />
      {waiting ? (
        <span className="min-w-0 truncate text-foreground/80">
          {waiting.text}
          {left > 0 ? `. Trying again in ${left}s` : ""}
        </span>
      ) : label ? (
        <span className="atlas-live-text">{label}</span>
      ) : (
        <span className="sr-only">Working</span>
      )}
      {parts.length > 0 && <span className="tnum shrink-0 text-2xs text-faint">{parts.join(", ")}</span>}
    </div>
  );
}
