"use client";

import * as React from "react";
import { AlertCircle, Layers, X } from "lucide-react";
import { describeGiveUp, type RepairState } from "@/lib/chat/artifact-repair";
import { cn } from "@/lib/utils";

export interface FoldNoticeState {
  count: number;
  ids: string[];
  auto: boolean;
}

function Strip({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-1">
      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-2/40 px-3 py-2 text-xs text-muted-foreground">
        {children}
      </div>
    </div>
  );
}

function Dismiss({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      onClick={onClick}
      aria-label="Dismiss"
      className={cn("shrink-0 rounded-md p-1 transition-colors hover:text-foreground", className)}
    >
      <X className="size-3.5" />
    </button>
  );
}

/**
 * Compaction happened. Said out loud, with an undo, because folding changes
 * what the model can see, and a silent change to that is the kind of thing
 * people discover by being confused later.
 */
export function FoldNotice({
  notice,
  incognito,
  onUndo,
  onDismiss,
}: {
  notice: FoldNoticeState;
  incognito: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  return (
    <Strip>
      <Layers className="size-3.5 shrink-0 text-action" />
      <span className="min-w-0">
        {notice.auto ? "Folded" : "You folded"} {notice.count} earlier message
        {notice.count === 1 ? "" : "s"} to free up context. They stay in the transcript; your
        artifacts and workspace are untouched.
        {/* The fold is written to disk everywhere except here. */}
        {incognito && " Temporary chat — this fold lasts for the session only."}
      </span>
      <button
        onClick={onUndo}
        className="ml-auto shrink-0 rounded-md px-2 py-1 font-medium text-foreground transition-colors hover:text-action"
      >
        Undo
      </button>
      <Dismiss onClick={onDismiss} />
    </Strip>
  );
}

/**
 * Self-repair, reported only when it did not work. A successful repair says
 * nothing; a failure is always surfaced, because silently giving up is worse
 * than the original bug.
 */
export function RepairNotice({
  repair,
  onFixAgain,
  onDismiss,
}: {
  repair: RepairState;
  onFixAgain: (errors: string[]) => void;
  onDismiss: () => void;
}) {
  if (repair.status !== "gave_up" || repair.surviving.length === 0) return null;
  const unfixable = repair.gaveUpBecause === "unfixable";
  return (
    <Strip>
      <AlertCircle className="size-3.5 shrink-0 text-danger" />
      <span className="min-w-0">{describeGiveUp(repair)}</span>
      {!unfixable && (
        <button
          onClick={() => onFixAgain(repair.surviving)}
          className="ml-auto shrink-0 rounded-md px-2 py-1 font-medium text-foreground transition-colors hover:text-action"
        >
          Fix again
        </button>
      )}
      <Dismiss onClick={onDismiss} className={unfixable ? "ml-auto" : undefined} />
    </Strip>
  );
}
