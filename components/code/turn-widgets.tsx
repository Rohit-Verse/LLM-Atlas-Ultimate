"use client";

/**
 * The pieces of an Atlas Code turn that are not plain messages: the mode
 * selector, the agent's checklist, plan approval, a question from the agent,
 * check results, the reviewer's verdict and the end-of-turn report.
 */

import * as React from "react";
import {
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleDot,
  ClipboardList,
  FileText,
  HelpCircle,
  Loader2,
  ScanSearch,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/markdown";
import type { PlanDecision, Todo, TurnReport } from "@/lib/code/engine/turn";
import { PERMISSION_MODES, type PermissionMode } from "@/lib/code/engine/permissions";
import type { Verdict } from "@/lib/engine/types";
import { getModelById } from "@/lib/catalog";
import { cn } from "@/lib/utils";

function formatUsd(n: number): string {
  if (n === 0) return "$0";
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

/** Ask / Accept edits / Plan / Auto. */
export function ModeSelect({
  mode,
  onChange,
  disabled,
}: {
  mode: PermissionMode;
  onChange: (m: PermissionMode) => void;
  disabled?: boolean;
}) {
  return (
    <label className="relative inline-flex h-8 shrink-0 items-center">
      <span className="sr-only">Permission mode</span>
      <select
        value={mode}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as PermissionMode)}
        title={PERMISSION_MODES.find((m) => m.id === mode)?.hint}
        className={cn(
          "h-8 appearance-none rounded-lg border border-border bg-surface pl-2 pr-6 text-xs outline-none focus:border-action/40 disabled:opacity-60",
          mode === "plan" && "border-action/40 text-action",
          mode === "auto" && "border-amber/40",
        )}
      >
        {PERMISSION_MODES.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 size-3 text-muted-foreground" />
    </label>
  );
}

/** The agent's checklist, pinned above the conversation. */
export function Checklist({ todos, running }: { todos: Todo[]; running: boolean }) {
  const [open, setOpen] = React.useState(true);
  const done = todos.filter((t) => t.status === "completed").length;
  const active = todos.find((t) => t.status === "in_progress");
  return (
    <div className="border-b border-border bg-surface/60 px-3 py-2">
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 text-left text-xs" aria-expanded={open}>
        <ClipboardList className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="font-medium">
          {done}/{todos.length} done
        </span>
        {!open && active && <span className="truncate text-muted-foreground">· {active.activeForm ?? active.content}</span>}
        <ChevronDown className={cn("ml-auto size-3 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto">
          {todos.map((t, i) => (
            <li key={i} className="flex items-start gap-1.5 text-xs">
              {t.status === "completed" ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
              ) : t.status === "in_progress" ? (
                running ? (
                  <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-action" />
                ) : (
                  <CircleDot className="mt-0.5 size-3.5 shrink-0 text-action" />
                )
              ) : (
                <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
              )}
              <span className={cn(t.status === "completed" && "text-muted-foreground line-through")}>
                {t.status === "in_progress" && t.activeForm ? t.activeForm : t.content}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Plan mode's approval: carry it out (asking about commands, or not at all), or keep planning. */
export function PlanCard({ plan, onResolve }: { plan: string; onResolve: (d: PlanDecision) => void }) {
  const [feedback, setFeedback] = React.useState("");
  return (
    <div role="region" aria-label="Plan approval" className="border-t border-action/30 bg-action/5 px-3 py-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
        <ClipboardList className="size-3.5 text-action" /> The agent has a plan
      </p>
      <div className="max-h-64 overflow-y-auto rounded-lg border border-border bg-surface/80 px-3 py-2 text-sm">
        <Markdown>{plan}</Markdown>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" onClick={() => onResolve({ approved: true, mode: "acceptEdits" })}>
          Approve
        </Button>
        <Button size="sm" variant="secondary" onClick={() => onResolve({ approved: true, mode: "auto" })} title="Carry it out without asking before commands">
          Approve and run without asking
        </Button>
        <input
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && feedback.trim()) onResolve({ approved: false, feedback: feedback.trim() });
          }}
          placeholder="Or say what to change…"
          className="h-8 min-w-[10rem] flex-1 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-action/40"
        />
        <Button size="sm" variant="ghost" onClick={() => onResolve({ approved: false, feedback: feedback.trim() || undefined })}>
          Keep planning
        </Button>
      </div>
    </div>
  );
}

/** A question the agent is waiting on. */
export function QuestionCard({
  question,
  options,
  onAnswer,
}: {
  question: string;
  options?: string[];
  onAnswer: (a: string) => void;
}) {
  const [text, setText] = React.useState("");
  return (
    <div role="region" aria-label="Question from the agent" className="border-t border-action/30 bg-action/5 px-3 py-2.5">
      <p className="mb-1.5 flex items-start gap-1.5 text-xs font-medium">
        <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-action" /> {question}
      </p>
      {options?.length ? (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {options.map((o) => (
            <Button key={o} size="sm" variant="secondary" onClick={() => onAnswer(o)}>
              {o}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="flex gap-1.5">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim()) onAnswer(text.trim());
          }}
          placeholder="Your answer…"
          className="h-8 flex-1 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-action/40"
        />
        <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => onAnswer(text.trim())}>
          Answer
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onAnswer("")}>
          Skip
        </Button>
      </div>
    </div>
  );
}

/** One check the project ran, with its output. */
export function VerdictRow({ verdict }: { verdict: Verdict }) {
  const [open, setOpen] = React.useState(!verdict.pass);
  return (
    <div className={cn("rounded-xl border px-3 py-1.5 text-xs", verdict.pass ? "border-border bg-surface/60" : "border-danger/30 bg-danger/10")}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 text-left" aria-expanded={open}>
        {verdict.pass ? <CheckCircle2 className="size-3.5 shrink-0 text-success" /> : <XCircle className="size-3.5 shrink-0 text-danger" />}
        <span className="font-medium capitalize">{verdict.check}</span>
        <code className="truncate text-2xs text-muted-foreground">{verdict.command}</code>
        <span className="ml-auto shrink-0 text-2xs tabular-nums text-muted-foreground">{(verdict.durationMs / 1000).toFixed(1)}s</span>
        <ChevronDown className={cn("size-3 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && verdict.evidence && (
        <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap break-all rounded-lg bg-surface/70 p-2 font-mono text-2xs text-muted-foreground">
          {verdict.evidence}
        </pre>
      )}
    </div>
  );
}

export function ReviewRow({ outcome, text, modelId }: { outcome: "pass" | "concerns"; text: string; modelId: string }) {
  const [open, setOpen] = React.useState(outcome === "concerns");
  const body = text.replace(/\n?REVIEW:\s*(pass|concerns)\s*$/i, "").trim();
  return (
    <div className={cn("rounded-xl border px-3 py-1.5 text-xs", outcome === "pass" ? "border-border bg-surface/60" : "border-amber/40 bg-amber/10")}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 text-left" aria-expanded={open}>
        <ScanSearch className={cn("size-3.5 shrink-0", outcome === "pass" ? "text-success" : "text-amber")} />
        <span className="font-medium">{outcome === "pass" ? "Review: no problems found" : "Review: concerns"}</span>
        <span className="truncate text-2xs text-muted-foreground">{getModelById(modelId)?.name ?? modelId}</span>
        <ChevronDown className={cn("ml-auto size-3 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && body && (
        <div className="mt-1.5 text-sm">
          <Markdown>{body}</Markdown>
        </div>
      )}
    </div>
  );
}

const VERIFICATION: Record<TurnReport["verification"], { label: string; tone: string }> = {
  passed: { label: "Checks passed", tone: "text-success" },
  failed: { label: "Checks failed", tone: "text-danger" },
  unverified: { label: "Unverified: the project has no test, lint, typecheck or build script", tone: "text-amber" },
  skipped: { label: "Not checked", tone: "text-muted-foreground" },
};

/** What the turn changed, and whether anything proves it works. */
export function TurnReportView({ report }: { report: TurnReport }) {
  if (!report.files.length && !report.verdicts.length) return null;
  const v = VERIFICATION[report.verification];
  return (
    <div className="rounded-2xl border border-border bg-surface/60 p-3 text-xs">
      <p className="mb-2 flex items-center gap-1.5 font-medium">
        <FileText className="size-3.5 text-muted-foreground" />
        {report.files.length} file{report.files.length === 1 ? "" : "s"} changed
        <span className="ml-auto text-2xs font-normal tabular-nums text-muted-foreground">
          {report.tokens > 0 && `${(report.tokens / 1000).toFixed(1)}k tokens · `}
          {formatUsd(report.costUsd)}
        </span>
      </p>
      {report.files.length > 0 && (
        <ul className="mb-2 space-y-0.5 font-mono text-2xs">
          {report.files.map((f) => (
            <li key={f.path}>
              <span
                className={cn(
                  "mr-1.5 inline-block w-14 text-right",
                  f.kind === "new" && "text-success",
                  f.kind === "modified" && "text-action",
                  f.kind === "deleted" && "text-danger",
                )}
              >
                {f.kind}
              </span>
              {f.path}
            </li>
          ))}
        </ul>
      )}
      <p className={cn("flex items-center gap-1.5", v.tone)}>
        {report.verification === "passed" ? <CheckCircle2 className="size-3" /> : report.verification === "failed" ? <XCircle className="size-3" /> : <Circle className="size-3" />}
        {v.label}
        {report.verdicts.length > 0 && <span className="text-muted-foreground">({report.verdicts.map((x) => x.command).join(", ")})</span>}
        {report.fixAttempts > 0 && <span className="text-muted-foreground">· {report.fixAttempts} fix attempt{report.fixAttempts === 1 ? "" : "s"}</span>}
      </p>
    </div>
  );
}
