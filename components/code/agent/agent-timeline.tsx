"use client";

import * as React from "react";
import { AlertCircle, Bot, ChevronDown, ClipboardList, HelpCircle, Info, Loader2, Minimize2, User } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { ReasoningBlock } from "@/components/reasoning-block";
import { ToolCall } from "@/components/tool-call";
import { ReviewRow, TurnReportView, VerdictRow } from "@/components/code/turn-widgets";
import type { UiEvent } from "@/lib/store/code-store";
import type { TraceEvent } from "@/lib/engine/types";
import { cn } from "@/lib/utils";

/** The conversation, one row per event, in the order it happened. */
export function AgentTimeline({ trace }: { trace: TraceEvent[] }) {
  return (
    <>
      {trace.map((ev) => (
        <TraceRow key={ev.seq} ev={ev} />
      ))}
    </>
  );
}

function parseTask(args: string): { description: string; prompt: string; role: string } {
  try {
    const a = JSON.parse(args || "{}");
    return {
      description: String(a.description ?? "").trim(),
      prompt: String(a.prompt ?? "").trim(),
      role: String(a.subagent_type ?? "explorer").trim() || "explorer",
    };
  } catch {
    return { description: "", prompt: "", role: "explorer" };
  }
}

/** A sub-agent: its role and task, what it is doing now, and its report. */
function SubagentRow({ ev }: { ev: Extract<UiEvent, { kind: "tool" }> }) {
  const [open, setOpen] = React.useState(false);
  const t = parseTask(ev.args);
  const running = ev.status === "running";
  return (
    <div className={cn("rounded-xl border px-3 py-2 text-xs", ev.status === "error" ? "border-danger/30 bg-danger/5" : "border-border bg-surface/60")}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 text-left" aria-expanded={open}>
        {running ? <Loader2 className="size-3.5 shrink-0 animate-spin text-action" /> : <Bot className="size-3.5 shrink-0 text-muted-foreground" />}
        <span className="font-medium capitalize">{t.role}</span>
        <span className="min-w-0 truncate text-muted-foreground">{t.description || t.prompt}</span>
        <ChevronDown className={cn("ml-auto size-3 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {ev.display && <p className="mt-0.5 truncate pl-5 text-2xs text-muted-foreground">{ev.display}</p>}
      {open && (
        <div className="mt-1.5 space-y-1.5 pl-5">
          {t.prompt && <p className="whitespace-pre-wrap text-muted-foreground">{t.prompt}</p>}
          {ev.result && (
            <div className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm">
              <Markdown>{ev.result}</Markdown>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TraceRow({ ev }: { ev: TraceEvent }) {
  switch (ev.kind) {
    case "user":
    case "assistant":
    case "tool":
    case "system": {
      if (ev.kind === "assistant" && !ev.streaming && !ev.text.trim() && !ev.reasoning.trim()) return null;
      if (ev.kind === "tool" && ev.name === "task") return <SubagentRow ev={ev as Extract<UiEvent, { kind: "tool" }>} />;
      // The checklist is pinned above the timeline; its updates are noise here.
      if (ev.kind === "tool" && ev.name === "todo_write" && ev.status !== "error") return null;
      return <EventRow ev={ev as UiEvent} />;
    }
    case "verdict":
      return <VerdictRow verdict={ev.verdict} />;
    case "review":
      return <ReviewRow outcome={ev.outcome} text={ev.text} modelId={ev.modelId} />;
    case "report":
      return <TurnReportView report={ev.report} />;
    case "plan":
      // While it waits, the approval card below shows it in full.
      if (ev.status === "pending")
        return (
          <p className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <ClipboardList className="size-3.5 text-action" /> Plan ready, waiting for your approval below.
          </p>
        );
      return (
        <div className="rounded-xl border border-border bg-surface/60 px-3 py-2 text-xs">
          <p className="mb-1 flex items-center gap-1.5 font-medium">
            <ClipboardList className="size-3.5 text-action" />
            Plan
            <span className="font-normal text-muted-foreground">· {ev.status === "approved" ? "approved" : "sent back"}</span>
          </p>
          <div className="max-h-48 overflow-y-auto text-sm">
            <Markdown>{ev.plan}</Markdown>
          </div>
          {ev.feedback && <p className="mt-1 text-muted-foreground">Your feedback: {ev.feedback}</p>}
        </div>
      );
    case "question":
      return (
        <div className="rounded-xl border border-border bg-surface/60 px-3 py-2 text-xs">
          <p className="flex items-start gap-1.5">
            <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-action" />
            <span className="font-medium">{ev.question}</span>
          </p>
          {ev.answer != null && <p className="mt-1 pl-5 text-muted-foreground">{ev.answer || "(skipped)"}</p>}
        </div>
      );
    case "compaction":
      return (
        <div className="flex items-center gap-2 px-1 text-2xs text-muted-foreground/70">
          <span className="h-px flex-1 bg-border" />
          <Minimize2 className="size-3" />
          Context compacted ({Math.round(ev.beforeTokens / 1000)}k → {Math.round(ev.afterTokens / 1000)}k tokens)
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    case "changeset":
      return (
        <p className="px-1 text-2xs text-muted-foreground">
          {ev.status === "reverted" ? "Reverted" : "Kept"} the changes from &ldquo;{ev.label}&rdquo;.
        </p>
      );
    case "steering":
      return (
        <div className="flex items-start gap-2 rounded-xl border border-border bg-surface/60 px-3 py-2 text-xs text-muted-foreground">
          <User className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <span className="font-medium text-foreground">Added while working:</span> {ev.text}
          </span>
        </div>
      );
    default:
      return null;
  }
}

function EventRow({ ev }: { ev: UiEvent }) {
  if (ev.kind === "user") {
    return (
      <div className="flex justify-end gap-2">
        <div className="max-w-[90%] whitespace-pre-wrap rounded-2xl bg-surface-3 px-3 py-2 text-sm">{ev.text}</div>
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-3 text-muted-foreground">
          <User className="size-3.5" />
        </span>
      </div>
    );
  }

  if (ev.kind === "assistant") {
    return (
      <div className="text-sm">
        {(ev.reasoning || (ev.streaming && !ev.text)) && <ReasoningBlock text={ev.reasoning} streaming={ev.streaming && !ev.text} />}
        {ev.text && (
          <div className="rounded-2xl border border-border bg-surface/60 px-3 py-2">
            <Markdown streaming={ev.streaming}>{ev.text}</Markdown>
            {ev.streaming && <span className="ml-0.5 inline-block h-3.5 w-1 animate-caret-blink bg-action align-text-bottom" />}
          </div>
        )}
      </div>
    );
  }

  if (ev.kind === "tool") {
    return (
      <ToolCall
        call={{
          id: ev.id,
          name: ev.display ? `${ev.name} · ${ev.display}` : ev.name,
          arguments: ev.args,
          result: ev.result,
          status: ev.status === "running" ? "running" : ev.status === "error" ? "error" : "done",
        }}
      />
    );
  }

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3 py-2 text-xs",
        ev.tone === "error" ? "border-danger/30 bg-danger/10 text-danger" : "border-border bg-surface/60 text-muted-foreground",
      )}
    >
      {ev.tone === "error" ? <AlertCircle className="mt-0.5 size-3.5 shrink-0" /> : <Info className="mt-0.5 size-3.5 shrink-0" />}
      {ev.text}
    </div>
  );
}
