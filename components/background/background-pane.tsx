"use client";

import * as React from "react";
import { Bot, ChevronDown, Layers, Server, SquareTerminal } from "lucide-react";
import { useNow } from "@/components/conversation/working";
import { Button } from "@/components/ui/button";
import { duration } from "@/lib/conversation/steps";
import { formatUsd } from "@/lib/chat/cost";
import { cn } from "@/lib/utils";
import type { Job, JobKind } from "@/lib/work/jobs";

const ICON: Record<JobKind, typeof Bot> = { helper: Bot, script: SquareTerminal, command: SquareTerminal, server: Server };
const SAID = { done: "Finished", failed: "Failed", stopped: "Stopped" };

/** Everything that goes on beside the answer: helpers, scripts, commands and servers, with time, cost and Stop. */
export function BackgroundPane({ jobs, onStop, outputOf }: { jobs: readonly Job[]; onStop: (id: string) => void; /** What it printed, where that is not in the job. */ outputOf?: (id: string) => string }) {
  const live = jobs.some((j) => j.state === "running");
  const now = useNow(live);
  if (!jobs.length) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-sm text-muted-foreground">
        <Layers className="size-6 opacity-50" aria-hidden />
        <p className="max-w-xs">Nothing is running. Helpers, commands and servers that Atlas starts show here, and you can stop each of them.</p>
      </div>
    );
  }
  const sorted = [...jobs].sort((a, b) => Number(b.state === "running") - Number(a.state === "running") || b.startedAt - a.startedAt);
  return (
    <ul className="h-full divide-y divide-border overflow-y-auto">
      {sorted.map((j) => (
        <Row key={j.id} job={j} now={now} onStop={onStop} outputOf={outputOf} />
      ))}
    </ul>
  );
}

function Row({ job: j, now, onStop, outputOf }: { job: Job; now: number; onStop: (id: string) => void; outputOf?: (id: string) => string }) {
  const [open, setOpen] = React.useState(false);
  const running = j.state === "running";
  const Icon = ICON[j.kind];
  const output = open ? (outputOf?.(j.id) || j.output || "") : "";
  const facts = [running ? j.note : j.note || SAID[j.state as keyof typeof SAID], duration(Math.max(0, (j.endedAt ?? now) - j.startedAt)), j.costUsd ? formatUsd(j.costUsd) : null].filter(Boolean);
  return (
    <li>
      <div className="flex items-center gap-2 pr-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
        >
          <Icon aria-hidden className={cn("size-4 shrink-0", running ? "text-action" : j.state === "failed" ? "text-danger" : "text-muted-foreground")} />
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm text-foreground", j.kind !== "helper" && "font-mono text-xs")}>{j.title}</span>
            <span className="tnum block truncate text-xs text-muted-foreground">{facts.join(", ")}</span>
          </span>
          <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        {running && (
          <Button size="sm" variant="ghost" aria-label={`Stop ${j.title}`} onClick={() => onStop(j.id)}>
            Stop
          </Button>
        )}
      </div>
      {open && (
        <pre className="mx-4 mb-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-code px-3 py-2 font-mono text-xs text-foreground/90">
          {output.trim() || (running ? "Nothing yet." : "It left no text.")}
        </pre>
      )}
    </li>
  );
}
