"use client";

import * as React from "react";
import { MakerMark } from "@/components/brand/maker-mark";
import { Maximize2, Minimize2, RotateCw, Square, X } from "lucide-react";
import { ModelPicker } from "@/components/catalog/model-picker";
import { Markdown } from "@/components/markdown";
import { AppLink } from "@/components/nav/app-link";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { blendedPrice, getModelById, modelScore } from "@/lib/catalog";
import { modelAvailability, type RouteEnv } from "@/lib/catalog/availability";
import { modelHref } from "@/lib/catalog/links";
import type { LaneState } from "@/lib/compare/types";
import { cn, formatUSD } from "@/lib/utils";

const CARD = "flex min-w-0 flex-col rounded-xl border bg-surface";
const TOP = "flex min-h-12 items-center gap-1 border-b border-border py-1.5 pl-3.5 pr-1.5";

export const isFree = (id: string, env: RouteEnv | null | undefined): boolean => {
  const m = getModelById(id);
  return !!m && !!env && modelAvailability(m, env).kind === "free";
};

/** A model that has not been asked yet. */
export function PickCard({
  id,
  env,
  problem,
  onChange,
  onRemove,
  onConnectKey,
}: {
  id: string;
  env: RouteEnv | null | undefined;
  /** Why it cannot answer here. */
  problem?: string;
  onChange: (id: string) => void;
  onRemove?: () => void;
  onConnectKey: () => void;
}) {
  const m = getModelById(id);
  const score = m && modelScore(m);
  return (
    <section aria-label={m?.name ?? id} className={cn(CARD, "min-h-32 border-border")}>
      <div className={cn(TOP, "justify-between pl-1.5")}>
        <span className="flex min-w-0 items-center pl-2">
          {m && <MakerMark maker={m.provider} size={20} />}
          <ModelPicker value={id} onChange={onChange} quiet className="text-base font-semibold text-foreground" />
        </span>
        {onRemove && (
          <IconButton label={`Remove ${m?.name ?? id}`} onClick={onRemove}>
            <X />
          </IconButton>
        )}
      </div>
      <div className="p-4 text-sm text-muted-foreground">
        {problem ? (
          <>
            <p>{problem}</p>
            <Button size="sm" className="mt-3" onClick={onConnectKey}>
              Add a key
            </Button>
          </>
        ) : (
          m &&
          env && (
            <p>
              {isFree(id, env) ? "Free here" : `${formatUSD(blendedPrice(m))} per million tokens`}
              {score !== undefined && `, score ${Math.round(score)}`}
            </p>
          )
        )}
      </div>
    </section>
  );
}

/** One model's answer, while it is written and after. */
export function AnswerCard({
  lane,
  env,
  best,
  awards,
  settled,
  open,
  onOpen,
  onBest,
  onStop,
  onRetry,
  onConnectKey,
  body,
  onScroll,
}: {
  lane: LaneState;
  env: RouteEnv | null | undefined;
  /** The person's own choice. */
  best: boolean;
  awards: string;
  /** Nothing is being done for this comparison any more. */
  settled: boolean;
  /** In full, over the whole width. */
  open: boolean;
  onOpen: () => void;
  onBest?: () => void;
  onStop?: () => void;
  onRetry?: () => void;
  onConnectKey: () => void;
  body: (el: HTMLDivElement | null) => void;
  onScroll: (el: HTMLDivElement) => void;
}) {
  const name = getModelById(lane.modelId)?.name ?? lane.modelId;
  const live = lane.status === "streaming";
  const keyless = lane.errorCode === "key_required" || lane.errorCode === "no_credit";
  return (
    <section aria-label={`${name}'s answer`} aria-busy={live} className={cn(CARD, best ? "border-action" : "border-border", open ? "order-first col-span-full" : "min-h-56")}>
      <header className={TOP}>
        <div className="min-w-0 flex-1">
          <AppLink href={modelHref(lane.modelId)} className="block truncate text-sm font-medium hover:underline">
            {name}
          </AppLink>
          {awards && <p className="truncate text-xs text-muted-foreground">{awards}</p>}
        </div>
        {live && onStop && (
          <IconButton label={`Stop ${name}`} onClick={onStop}>
            <Square className="!size-3 fill-current" />
          </IconButton>
        )}
        {lane.text && (
          <IconButton label={open ? "Back beside the others" : "Read this one in full"} onClick={onOpen}>
            {open ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        )}
      </header>

      <div
        ref={body}
        tabIndex={open ? undefined : 0}
        onScroll={(e) => onScroll(e.currentTarget)}
        className={cn("min-h-0 flex-1 p-4 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60", !open && "max-h-[26rem] overflow-y-auto")}
      >
        {lane.text && <Markdown className={cn(open && "mx-auto max-w-[70ch] text-body")}>{lane.text}</Markdown>}
        {lane.status === "error" ? (
          <div role="alert" className={cn("text-soft", lane.text && "mt-3 border-t border-border pt-3")}>
            <p>{lane.error}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {keyless && (
                <Button size="sm" onClick={onConnectKey}>
                  Add a key
                </Button>
              )}
              {!lane.blocked && onRetry && (
                <Button size="sm" onClick={onRetry}>
                  <RotateCw /> Try again
                </Button>
              )}
            </div>
          </div>
        ) : (
          !lane.text && lane.status === "stopped" && <p className="text-muted-foreground">Stopped before it answered.</p>
        )}
      </div>

      <footer className="flex min-h-12 items-center gap-2 px-4 pb-2 text-xs text-muted-foreground">
        <span className={cn("tnum min-w-0 flex-1", live && "atlas-live-text")}>{status(lane, isFree(lane.modelId, env))}</span>
        {settled && lane.text && onBest && (
          <Button size="sm" variant={best ? "secondary" : "ghost"} aria-pressed={best} onClick={onBest}>
            {best ? "Your pick" : "Best one"}
          </Button>
        )}
      </footer>
    </section>
  );
}

function status(lane: LaneState, free: boolean): string {
  if (lane.status === "streaming") return lane.text ? "Writing" : "Thinking";
  if (lane.status === "queued") return "Waiting for its turn";
  if (!lane.text) return "";
  const { totalMs, completionTokens, costUsd, truncated, failovers } = lane.meters;
  return [
    totalMs && `${(totalMs / 1000).toFixed(1)} s`,
    completionTokens && `${completionTokens.toLocaleString("en-US")} tokens`,
    free ? "free" : costUsd !== undefined && formatUSD(costUsd, { precise: true }),
    truncated && "cut short",
    lane.status === "stopped" && "stopped",
    !!failovers && "from a second provider",
  ]
    .filter(Boolean)
    .join(", ");
}
