"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { formatUsd } from "@/lib/chat/cost";
import {
  EMPTY_RUN_CLOCK,
  EMPTY_RUN_METERS,
  useChatRunStore,
} from "@/lib/chat/session/run-store";
import { cn } from "@/lib/utils";

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function compact(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : `${n}`;
}

/**
 * What the running turn is costing, in one line above the composer.
 *
 * Only while a turn runs, and only the meters that mean something for it: a
 * quick answer shows its clock; a turn that has used tools adds its rounds; a
 * turn that has spent money adds the spend against its ceiling. The numbers are
 * the ones the budget enforces, read from the run store, so they are right
 * even after the user has looked at another conversation and come back.
 */
export function RunStatusBar({
  runKey,
  contextWindow,
}: {
  runKey: string;
  /** The model's window in tokens, for the context meter. */
  contextWindow?: number;
}) {
  const running = useChatRunStore((s) => runKey in s.running);
  const meters = useChatRunStore((s) => s.meters[runKey] ?? EMPTY_RUN_METERS);
  const elapsed = useChatRunStore((s) => (s.clocks[runKey] ?? EMPTY_RUN_CLOCK).elapsedMs);
  if (!running) return null;

  // Between attempts after a transient failure. Said plainly, with the count,
  // so a pause reads as the app handling it rather than as a hang.
  if (meters.retry && meters.retry.until > 0) {
    const secs = Math.max(0, Math.ceil((meters.retry.until - Date.now()) / 1000));
    return (
      <div
        role="status"
        className="mx-auto mb-1.5 flex max-w-3xl items-center gap-2 px-2 text-2xs text-muted-foreground"
      >
        <Loader2 className="size-3 shrink-0 animate-spin text-warning" aria-hidden />
        <span className="font-medium text-foreground/80">Couldn&rsquo;t reach the model</span>
        <span aria-hidden>·</span>
        <span className="tnum">
          retrying{secs > 0 ? ` in ${secs}s` : "…"} (attempt {meters.retry.attempt} of{" "}
          {meters.retry.max})
        </span>
        <span className="ml-auto hidden sm:inline">
          <kbd className="rounded border border-border px-1 font-sans">Esc</kbd> to stop
        </span>
      </div>
    );
  }

  const contextTokens = Math.round(meters.contextChars / 4);
  const contextShare = contextWindow ? contextTokens / contextWindow : 0;
  const parts: React.ReactNode[] = [<span key="clock" className="tnum">{clock(elapsed)}</span>];
  if (meters.rounds > 0)
    parts.push(
      <span key="rounds" className="tnum">
        round {meters.rounds}/{meters.maxRounds}
      </span>,
    );
  if (meters.spentUsd > 0)
    parts.push(
      <span key="spend" className="tnum">
        {formatUsd(meters.spentUsd)} of {formatUsd(meters.maxUsd)}
      </span>,
    );
  if (contextTokens > 0 && contextWindow)
    parts.push(
      <span key="ctx" className={cn("tnum", contextShare > 0.8 && "text-warning")}>
        context {compact(contextTokens)}/{compact(contextWindow)}
      </span>,
    );

  return (
    <div
      role="status"
      aria-live="off"
      className="mx-auto mb-1.5 flex max-w-3xl items-center gap-2 px-2 text-2xs text-muted-foreground"
    >
      <Loader2 className="size-3 shrink-0 animate-spin text-action" aria-hidden />
      <span className="font-medium text-foreground/80">Working</span>
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          <span aria-hidden>·</span>
          {p}
        </React.Fragment>
      ))}
      <span className="ml-auto hidden sm:inline">
        <kbd className="rounded border border-border px-1 font-sans">Esc</kbd> to stop
      </span>
    </div>
  );
}
