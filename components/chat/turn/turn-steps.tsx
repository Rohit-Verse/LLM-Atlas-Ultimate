"use client";

import * as React from "react";
import {
  AlertTriangle,
  BookMarked,
  Brain,
  ChevronRight,
  Code2,
  Compass,
  ExternalLink,
  FileText,
  Github,
  Globe,
  History,
  ListChecks,
  MessageCircleQuestion,
  Loader2,
  Plug,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal,
  Unplug,
  Users,
  Wrench,
} from "lucide-react";
import { Collapsible } from "@/components/ui/collapsible";
import type { MessagePart } from "@/lib/agent-core/types";
import { buildActivity, type ActivityEntry, type ActivityInput } from "@/lib/chat/activity";
import { partsOf, processParts } from "@/lib/chat/parts";
import {
  describeToolCall,
  type StepDetail,
  type StepIcon,
  type StepStatus,
} from "@/lib/conversation/tool-display";
import { blocksOf, groupLabel } from "@/lib/conversation/steps";
import type { StoredToolCall } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const ICONS: Partial<Record<StepIcon, React.ComponentType<{ className?: string }>>> = {
  search: Globe,
  code: Terminal,
  file: FileText,
  memory: BookMarked,
  history: History,
  agents: Users,
  skill: Sparkles,
  github: Github,
  tasks: ListChecks,
  question: MessageCircleQuestion,
  atlas: Compass,
  connector: Plug,
  tool: Wrench,
};

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Everything a reply did before its answer, in the order it did it.
 *
 * Open while the model is working, so each search, run and file write appears
 * the moment it starts; folded to one line ("Thought for 12s · searched the web
 * twice") once the answer begins, because by then the answer is what the person
 * is reading. A failed step keeps it open. Replaces the generic activity row,
 * which named tools by their function name and showed raw JSON.
 */
export function TurnSteps({
  parts,
  reasoning,
  toolCalls,
  streaming,
  answering,
  defaultOpen = false,
  continuations,
  truncated,
  artifactErrors,
  capabilityDowngrade,
  recovered,
  toolOutput,
}: Omit<ActivityInput, "streaming"> & {
  parts?: MessagePart[];
  toolCalls?: StoredToolCall[];
  /** The turn is still running. */
  streaming: boolean;
  /** Answer text has started (or the turn is over and has one). */
  answering: boolean;
  defaultOpen?: boolean;
  /** Live output of tools that stream, by call id. */
  toolOutput?: Record<string, string>;
}) {
  const steps = React.useMemo(
    () =>
      parts?.length
        ? processParts(parts)
        : partsOf({ content: "", reasoning, toolCalls, parts: undefined }),
    [parts, reasoning, toolCalls],
  );
  const notes = React.useMemo(
    () =>
      buildActivity({
        continuations,
        truncated,
        artifactErrors,
        capabilityDowngrade,
        recovered,
        streaming: false,
      }).entries.filter((e) => e.kind !== "thinking" && e.kind !== "tool"),
    [continuations, truncated, artifactErrors, capabilityDowngrade, recovered],
  );
  const failed =
    notes.some((n) => n.status === "error") ||
    steps.some((s) => s.type === "tool" && s.status === "error");
  const working = streaming && !answering;
  const [userOpen, setUserOpen] = React.useState<boolean | null>(null);
  const open = userOpen ?? (defaultOpen || failed || working);

  if (!steps.length && !notes.length) {
    // Nothing recorded yet: say the turn is alive rather than show nothing.
    return working ? (
      <div className="my-2 flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Loader2 className="size-3.5 animate-spin text-action" aria-hidden />
        <span className="animate-pulse">Thinking…</span>
      </div>
    ) : null;
  }

  const last = steps[steps.length - 1];
  const headline = working
    ? last?.type === "tool"
      ? stepHeadline(last)
      : last?.type === "thinking"
        ? "Thinking…"
        : "Working…"
    : groupLabel(blocksOf(steps).flatMap((b) => (b.kind === "steps" ? b.steps : []))) || "Details";

  return (
    <div className="my-2" data-testid="turn-steps">
      <button
        onClick={() => setUserOpen(!open)}
        aria-expanded={open}
        className="group/steps flex min-h-11 max-w-full items-center gap-2 rounded-lg py-1 pr-2 text-left text-xs text-muted-foreground hover:text-foreground sm:min-h-0"
      >
        {working ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-action" aria-hidden />
        ) : failed ? (
          <AlertTriangle className="size-3.5 shrink-0 text-danger" aria-hidden />
        ) : (
          <Sparkles className="size-3.5 shrink-0 text-action" aria-hidden />
        )}
        <span className={cn("min-w-0 truncate", failed && !working && "text-danger")}>{headline}</span>
        <ChevronRight
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
          aria-hidden
        />
      </button>
      <Collapsible open={open}>
        <ol className="relative ml-[7px] mt-1 space-y-0.5 border-l border-border pl-4">
          {steps.map((p, i) => (
            <StepRow
              key={p.type === "tool" ? p.id : `${p.type}-${i}`}
              part={p}
              live={streaming && i === steps.length - 1}
              output={p.type === "tool" ? toolOutput?.[p.id] : undefined}
            />
          ))}
          {notes.map((n) => (
            <NoteRow key={n.id} entry={n} />
          ))}
        </ol>
      </Collapsible>
    </div>
  );
}

function stepHeadline(part: Extract<MessagePart, { type: "tool" }>): string {
  const v = describeToolCall({
    name: part.name,
    arguments: part.arguments,
    status: part.status as StepStatus,
    display: part.display,
  });
  return v.target ? `${v.label} · ${v.target}` : v.label;
}

function StepRow({ part, live, output }: { part: MessagePart; live: boolean; output?: string }) {
  const [open, setOpen] = React.useState(false);

  if (part.type === "thinking") {
    const secs = part.ms ? Math.max(1, Math.round(part.ms / 1000)) : 0;
    const label = live ? "Thinking…" : secs ? `Thought for ${secs}s` : "Thought";
    return (
      <li>
        <RowButton open={open} onToggle={() => setOpen((v) => !v)} expandable={!!part.text.trim()}>
          <Brain className="size-3.5 shrink-0" aria-hidden />
          <span className={cn(live && "animate-pulse")}>{label}</span>
        </RowButton>
        <Collapsible open={open}>
          <p className="mb-2 mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-2/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {part.text.trim()}
          </p>
        </Collapsible>
      </li>
    );
  }

  if (part.type === "text") {
    if (!part.text.trim()) return null;
    // What the model said between steps. Plain on purpose: narration, not the
    // answer, and it should not carry the answer's weight.
    return (
      <li className="py-1 text-xs leading-relaxed text-muted-foreground">
        <p className="whitespace-pre-wrap break-words">{part.text.trim()}</p>
      </li>
    );
  }

  if (part.type !== "tool") return null;
  const status = part.status as StepStatus;
  const view = describeToolCall({
    name: part.name,
    arguments: part.arguments,
    result: part.result,
    status,
    display: part.display,
  });
  const Icon = ICONS[view.icon] ?? Wrench;
  const busy = status === "writing" || status === "running";
  return (
    <li>
      <RowButton open={open} onToggle={() => setOpen((v) => !v)} expandable>
        {busy ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-action" aria-hidden />
        ) : (
          <Icon className={cn("size-3.5 shrink-0", status === "error" && "text-danger")} aria-hidden />
        )}
        <span className={cn("shrink-0 font-medium text-foreground/90", status === "error" && "text-danger")}>
          {view.label}
        </span>
        {view.target && (
          <span className="min-w-0 truncate text-muted-foreground" title={view.target}>
            {view.target}
          </span>
        )}
      </RowButton>
      <Collapsible open={open}>
        <div className="mb-2 mt-1">
          <StepDetailView detail={view.detail} liveOutput={busy ? output : undefined} />
        </div>
      </Collapsible>
    </li>
  );
}

function RowButton({
  open,
  onToggle,
  expandable,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  expandable: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={expandable ? onToggle : undefined}
      aria-expanded={expandable ? open : undefined}
      disabled={!expandable}
      className="group/row flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md py-1 text-left text-xs text-muted-foreground enabled:hover:text-foreground disabled:cursor-default sm:min-h-0"
    >
      {children}
      {expandable && (
        <ChevronRight
          className={cn(
            "ml-auto size-3 shrink-0 opacity-0 transition group-hover/row:opacity-100",
            open && "rotate-90 opacity-100",
          )}
          aria-hidden
        />
      )}
    </button>
  );
}

const PRE =
  "max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-code p-2.5 font-mono text-xs leading-relaxed text-foreground/90";

function pretty(raw?: string): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function StepDetailView({ detail, liveOutput }: { detail: StepDetail; liveOutput?: string }) {
  if (detail.kind === "sources") {
    return (
      <ol className="space-y-1">
        {detail.sources.slice(0, 8).map((s, i) => (
          <li key={s.url + i}>
            <a
              href={s.url}
              target="_blank"
              rel="noreferrer"
              className="group flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-surface-2/70"
            >
              <span className="grid size-4 shrink-0 place-items-center rounded bg-surface-3 text-2xs text-muted-foreground">
                {i + 1}
              </span>
              <span className="min-w-0 truncate text-foreground group-hover:text-action">{s.title}</span>
              <span className="ml-auto shrink-0 text-2xs text-muted-foreground">{hostOf(s.url)}</span>
              <ExternalLink className="size-3 shrink-0 opacity-0 group-hover:opacity-100" aria-hidden />
            </a>
          </li>
        ))}
      </ol>
    );
  }
  if (detail.kind === "code") {
    const output = liveOutput ?? detail.output;
    return (
      <div className="space-y-1.5">
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="flex items-center gap-1.5 border-b border-border bg-surface-2/60 px-2.5 py-1 text-2xs text-muted-foreground">
            <Code2 className="size-3" aria-hidden />
            {detail.lang || "code"}
          </div>
          <pre className={cn(PRE, "rounded-none")}>{detail.code}</pre>
        </div>
        {output?.trim() && (
          <div>
            <div className="mb-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">Output</div>
            <pre className={PRE}>{output.trim()}</pre>
          </div>
        )}
      </div>
    );
  }
  if (detail.kind === "text") return <pre className={PRE}>{detail.text}</pre>;
  return (
    <div className="space-y-1.5">
      <pre className={PRE}>{pretty(detail.input) || "—"}</pre>
      {detail.output !== undefined && <pre className={PRE}>{pretty(detail.output)}</pre>}
    </div>
  );
}

function NoteRow({ entry }: { entry: ActivityEntry }) {
  const Icon =
    entry.kind === "continuation"
      ? RefreshCw
      : entry.kind === "recovery"
        ? RotateCcw
        : entry.kind === "artifact-error"
          ? Code2
          : entry.kind === "downgrade"
            ? Unplug
            : AlertTriangle;
  return (
    <li
      className={cn(
        "flex items-start gap-2 rounded-md py-1 text-2xs",
        entry.status === "error" ? "text-danger" : "text-muted-foreground",
      )}
    >
      <Icon className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {entry.label}
        {entry.detail && <> · {entry.detail}</>}
      </span>
    </li>
  );
}
