"use client";

import * as React from "react";
import {
  BookMarked,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Compass,
  ExternalLink,
  FilePen,
  FileText,
  GitBranch,
  Github,
  Globe,
  History,
  Info,
  Lightbulb,
  ListChecks,
  MessageCircleQuestion,
  MousePointerClick,
  Plug,
  Search,
  Sparkles,
  SquareTerminal,
  Users,
  Wrench,
} from "lucide-react";
import { Collapsible } from "@/components/ui/collapsible";
import { useThreadActions } from "@/components/conversation/actions";
import { DiffCount, EditDiff, FileDiff } from "@/components/conversation/diff";
import { diffLines, diffStat } from "@/lib/diff";
import {
  duration,
  groupLabel,
  hasFailed,
  isBusy,
  liveLabel,
  stepLabel,
  type NoteStep,
  type Step,
  type ThinkingStep,
  type ToolStep,
} from "@/lib/conversation/steps";
import { describeToolCall, type StepDetail, type StepIcon } from "@/lib/conversation/tool-display";
import { cn } from "@/lib/utils";

const ICONS: Record<StepIcon, React.ComponentType<{ className?: string }>> = {
  search: Globe,
  code: SquareTerminal,
  file: FileText,
  edit: FilePen,
  find: Search,
  memory: BookMarked,
  history: History,
  agents: Users,
  skill: Sparkles,
  github: Github,
  git: GitBranch,
  browser: MousePointerClick,
  tasks: ListChecks,
  question: MessageCircleQuestion,
  atlas: Compass,
  connector: Plug,
  tool: Wrench,
};

/**
 * The work between two pieces of a reply, as one quiet line.
 *
 * While it happens the line says what is happening now. Once done it says what
 * was done ("Read 3 files, edited app.js"), and opens into each step, which
 * opens into its detail. Nothing here is boxed or coloured unless something
 * went wrong: the reply is what the person came to read.
 */
export const Steps = React.memo(function Steps({
  steps,
  live = false,
  startOpen = false,
}: {
  steps: Step[];
  /** This is the last thing in a reply still being made. */
  live?: boolean;
  startOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(startOpen);
  // Only when it ended on one. A try that failed and was then made good is a detail, and is marked in the list.
  const did = steps.filter((s) => s.kind !== "thinking");
  const failed = did.length > 1 && hasFailed(did[did.length - 1]) && !did.every(hasFailed);
  // One step needs no list around it: its line opens straight into its detail.
  const only = steps.length === 1 ? steps[0] : null;
  if (only && !live) return <StepRow step={only} />;

  return (
    <div className="my-1" data-testid="steps">
      <Line open={open} onToggle={() => setOpen((v) => !v)}>
        {live ? (
          <span className="atlas-live-text min-w-0 truncate">{liveLabel(steps)}</span>
        ) : (
          <span className="min-w-0 truncate">{groupLabel(steps)}</span>
        )}
        {!live && failed && <span className="shrink-0 text-2xs text-faint">last step failed</span>}
      </Line>
      <Collapsible open={open}>
        <ol className="ml-[7px] border-l border-border pl-3.5">
          {steps.map((s) => (
            <li key={s.id}>
              <StepRow step={s} nested />
            </li>
          ))}
        </ol>
      </Collapsible>
    </div>
  );
});

function Line({
  open,
  onToggle,
  children,
  className,
}: {
  open: boolean;
  /** Missing when there is nothing inside. */
  onToggle?: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={!onToggle}
      aria-expanded={onToggle ? open : undefined}
      className={cn(
        "group/line flex min-h-9 max-w-full items-center gap-1.5 rounded-md text-left text-sm text-muted-foreground transition-colors enabled:hover:text-foreground sm:min-h-7",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        className,
      )}
    >
      {children}
      {onToggle && (
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 opacity-60 transition group-hover/line:opacity-100",
            open && "rotate-90 opacity-100",
          )}
        />
      )}
    </button>
  );
}

function StepRow({ step, nested }: { step: Step; nested?: boolean }) {
  if (step.kind === "thinking") return <ThinkingRow step={step} nested={nested} />;
  if (step.kind === "note") return <NoteRow step={step} nested={nested} />;
  return <ToolRow step={step} nested={nested} />;
}

const wrap = (nested?: boolean) => (nested ? undefined : "my-1");

function ThinkingRow({ step, nested }: { step: ThinkingStep; nested?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const label = step.ms && step.ms >= 1000 ? `Thought for ${duration(step.ms)}` : "Thought";
  return (
    <div className={wrap(nested)}>
      <Line open={open} onToggle={() => setOpen((v) => !v)}>
        {nested && <Lightbulb className="size-3.5 shrink-0" aria-hidden />}
        <span>{label}</span>
      </Line>
      <Collapsible open={open}>
        <p className="mb-2 max-h-72 overflow-auto whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm leading-relaxed text-muted-foreground">
          {step.text.trim()}
        </p>
      </Collapsible>
    </div>
  );
}

function NoteRow({ step, nested }: { step: NoteStep; nested?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const Icon = step.tone === "good" ? CircleCheck : step.tone === "bad" ? CircleAlert : Info;
  return (
    <div className={wrap(nested)}>
      <Line open={open} onToggle={step.detail?.trim() ? () => setOpen((v) => !v) : undefined}>
        <Icon
          aria-hidden
          className={cn("size-3.5 shrink-0", step.tone === "good" && "text-success", step.tone === "bad" && "text-danger")}
        />
        <span className="min-w-0 truncate" title={step.text}>
          {step.text}
        </span>
      </Line>
      {step.detail && (
        <Collapsible open={open}>
          <pre className={PRE}>{step.detail.trim()}</pre>
        </Collapsible>
      )}
    </div>
  );
}

function ToolRow({ step, nested }: { step: ToolStep; nested?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const { openFile, openChanges } = useThreadActions();
  const busy = isBusy(step);
  const bad = step.status === "error";
  const view = stepLabel(step);
  const { icon, detail } = React.useMemo(
    () =>
      describeToolCall({ name: step.name, arguments: step.args, result: step.result, status: step.status, display: step.display }),
    [step.name, step.args, step.result, step.status, step.display],
  );
  const stats = React.useMemo(() => {
    const changes: readonly { before: string | null; after: string | null }[] = step.changes?.length ? step.changes : detail.kind === "edits" && !busy && !bad ? detail.edits : [];
    if (!changes.length) return null;
    const total = { added: 0, removed: 0 };
    for (const c of changes) {
      const s = countChange(c.before, c.after);
      total.added += s.added;
      total.removed += s.removed;
    }
    return total;
  }, [step.changes, detail, busy, bad]);
  const Icon = bad ? CircleAlert : ICONS[icon];
  const path = step.changes?.length === 1 ? step.changes[0].path : icon === "file" || icon === "edit" ? view.target : undefined;

  return (
    <div className={wrap(nested)}>
      <Line open={open} onToggle={() => setOpen((v) => !v)}>
        {nested && <Icon className={cn("size-3.5 shrink-0", bad && "text-danger")} aria-hidden />}
        <span className={cn("shrink-0", busy && "atlas-live-text", !view.target && "min-w-0 shrink truncate")}>{view.label}</span>
        {view.target && (
          <span
            className={cn("min-w-0 truncate", view.mono ? "font-mono text-xs text-foreground/80" : "text-foreground/80")}
            title={view.target}
          >
            {view.target}
          </span>
        )}
        {view.extra && <span className="tnum shrink-0 text-2xs text-faint">{view.extra}</span>}
        {stats && <DiffCount {...stats} className="text-2xs" />}
        {step.ms !== undefined && step.ms >= 5_000 && (
          <span className="tnum shrink-0 text-2xs text-faint">{duration(step.ms)}</span>
        )}
      </Line>
      <Collapsible open={open}>
        <div className="mb-2 space-y-1.5">
          {step.children?.length ? (
            <ol className="ml-[7px] border-l border-border pl-3.5">
              {step.children.map((c) => (
                <li key={c.id}>
                  <ToolRow step={c} nested />
                </li>
              ))}
            </ol>
          ) : null}
          {step.changes?.length ? (
            step.changes.slice(0, 20).map((c) => (
              <div key={c.path} className="overflow-hidden rounded-lg border border-border">
                <div className="flex items-center gap-2 border-b border-border bg-surface-2/50 px-2.5 py-1 text-2xs text-muted-foreground">
                  <span className="min-w-0 truncate font-mono">{c.path}</span>
                  <span className="ml-auto flex shrink-0 gap-2.5">
                    {openFile && c.after !== null && <TextButton onClick={() => openFile(c.path)}>Open file</TextButton>}
                    {openChanges && <TextButton onClick={() => openChanges(c.path)}>View change</TextButton>}
                  </span>
                </div>
                <FileDiff before={c.before} after={c.after} className="max-h-80" />
              </div>
            ))
          ) : (
            <StepDetailView detail={detail} liveOutput={busy ? step.output : undefined} />
          )}
          {path && !step.changes?.length && openFile && !bad && !busy && (
            <TextButton onClick={() => openFile(path)}>Open file</TextButton>
          )}
        </div>
      </Collapsible>
    </div>
  );
}

function countChange(before: string | null, after: string | null) {
  if (before === null) return { added: after ? after.replace(/\n$/, "").split("\n").length : 0, removed: 0 };
  if (after === null) return { added: 0, removed: before.replace(/\n$/, "").split("\n").length };
  return diffStat(diffLines(before, after));
}

function TextButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-2xs font-medium text-muted-foreground hover:text-foreground">
      {children}
    </button>
  );
}

const PRE =
  "max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-code p-2.5 font-mono text-xs leading-relaxed text-foreground/90";

function pretty(raw?: string): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function StepDetailView({ detail, liveOutput }: { detail: StepDetail; liveOutput?: string }) {
  if (detail.kind === "sources") {
    return (
      <>
        {detail.note && <p className="px-1.5 pb-1 text-xs text-muted-foreground">{detail.note}</p>}
        <ol>
          {detail.sources.slice(0, 10).map((s, i) => (
            <li key={s.url + i}>
              <a
                href={s.url}
                target="_blank"
                rel="noreferrer"
                className="group flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-surface-2"
              >
                <span className="min-w-0 truncate text-foreground group-hover:text-action">{s.title}</span>
                <span className="ml-auto shrink-0 text-muted-foreground">{hostOf(s.url)}</span>
                <ExternalLink className="size-3 shrink-0 opacity-0 group-hover:opacity-100" aria-hidden />
              </a>
            </li>
          ))}
        </ol>
      </>
    );
  }
  if (detail.kind === "edits") {
    return (
      <div className="space-y-1.5">
        {detail.edits.slice(0, 20).map((e, i) => (
          <EditDiff key={i} {...e} />
        ))}
        {detail.output && <pre className={PRE}>{detail.output}</pre>}
      </div>
    );
  }
  if (detail.kind === "text") return <pre className={PRE}>{detail.text}</pre>;
  if (detail.kind === "code") {
    const output = (liveOutput ?? detail.output)?.trim();
    const shell = detail.lang === "bash";
    return (
      <div className="overflow-hidden rounded-lg bg-code">
        {detail.code && (
          <pre className={cn(PRE, "rounded-none", output && "border-b border-border")}>
            {shell && <span className="select-none text-faint">$ </span>}
            {detail.code}
          </pre>
        )}
        {output && <pre className={cn(PRE, "rounded-none text-foreground/70")}>{output}</pre>}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {detail.input && detail.input !== "{}" && <pre className={PRE}>{pretty(detail.input)}</pre>}
      {detail.output !== undefined && <pre className={PRE}>{pretty(detail.output)}</pre>}
    </div>
  );
}
