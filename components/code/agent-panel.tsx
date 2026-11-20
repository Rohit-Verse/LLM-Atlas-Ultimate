"use client";

import * as React from "react";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import {
  Play,
  Square,
  Loader2,
  Check,
  User,
  AlertCircle,
  Trash2,
  History,
  Info,
  Settings2,
  MessagesSquare,
  ShieldQuestion,
  Pencil,
  Plus,
  ArrowRightLeft,
  ClipboardList,
  HelpCircle,
  Minimize2,
} from "lucide-react";
import { AtlasMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Markdown } from "@/components/markdown";
import { ReasoningBlock } from "@/components/reasoning-block";
import { ToolCall } from "@/components/tool-call";
import { ConfigDialog } from "@/components/code/config-dialog";
import { ChangeSetReview } from "@/components/code/changeset-review";
import {
  Checklist,
  ModeSelect,
  PlanCard,
  QuestionCard,
  ReviewRow,
  TurnReportView,
  VerdictRow,
} from "@/components/code/turn-widgets";
import { CODE_COMMANDS, useCodeStore, type UiEvent } from "@/lib/store/code-store";
import type { TraceEvent } from "@/lib/engine/types";
import { TASK_TEMPLATES } from "@/lib/engine/templates";
import type { CodeSessionMeta } from "@/lib/code/sessions";
import { getModelById } from "@/lib/catalog";
import { firstPickable } from "@/lib/catalog/picker";
import { defaultAgentModel } from "@/lib/catalog/defaults";
import { ModelPicker } from "@/components/catalog/model-picker";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { timeAgo, cn } from "@/lib/utils";

const SLASH = [
  ...CODE_COMMANDS.map((c) => ({ command: c.command, label: c.command.slice(1), description: c.description })),
  ...TASK_TEMPLATES.map((t) => ({ command: t.command, label: t.label, description: t.description })),
];

/** The `@path` being typed at the caret, if any. */
function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([\w./-]*)$/.exec(before);
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

export function AgentPanel({ keyHeaders }: { keyHeaders: Record<string, string> }) {
  const status = useCodeStore((s) => s.status);
  const bootNote = useCodeStore((s) => s.bootNote);
  const trace = useCodeStore((s) => s.trace);
  const running = useCodeStore((s) => s.running);
  const checkpoints = useCodeStore((s) => s.checkpoints);
  const modelId = useCodeStore((s) => s.modelId);
  const mode = useCodeStore((s) => s.mode);
  const todos = useCodeStore((s) => s.todos);
  const paths = useCodeStore((s) => s.paths);
  const pendingPlan = useCodeStore((s) => s.pendingPlan);
  const pendingApproval = useCodeStore((s) => s.pendingApproval);
  const pendingQuestion = useCodeStore((s) => s.pendingQuestion);
  const pendingChangeSet = useCodeStore((s) => s.pendingChangeSet);
  const runCostUsd = useCodeStore((s) => s.runCostUsd);
  const runTokens = useCodeStore((s) => s.runTokens);
  const sessionId = useCodeStore((s) => s.sessionId);
  const sessions = useCodeStore((s) => s.sessions);
  const composerDraft = useCodeStore((s) => s.composerDraft);
  const store = useCodeStore.getState();

  const [goal, setGoal] = React.useState("");
  const [caret, setCaret] = React.useState(0);
  const [cpOpen, setCpOpen] = React.useState(false);
  const [sessOpen, setSessOpen] = React.useState(false);
  const [configOpen, setConfigOpen] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const [atBottom, setAtBottom] = React.useState(true);
  const snapshot = useCatalogSnapshot();
  const env = useRouteEnv();

  const slashQuery = /^\/[a-z-]*$/i.test(goal.trim()) ? goal.trim().toLowerCase() : null;
  const slashMatches = slashQuery ? SLASH.filter((t) => t.command.startsWith(slashQuery)) : [];
  const mention = mentionAt(goal, caret);
  const mentionMatches = mention
    ? paths.filter((p) => p.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 8)
    : [];

  // A conversation rewind hands the rewound message back to the composer.
  React.useEffect(() => {
    if (composerDraft === null) return;
    const d = useCodeStore.getState().takeComposerDraft();
    if (d) {
      setGoal(d);
      inputRef.current?.focus();
    }
  }, [composerDraft]);

  // Default the model to the first free tool-capable one, but only once the
  // persisted store has rehydrated, so a saved choice is never clobbered by
  // the pre-hydration empty value.
  React.useEffect(() => {
    const applyDefault = () => {
      const { modelId: current, setModelId: set } = useCodeStore.getState();
      const preferred = firstPickable(env, [current, defaultAgentModel()].filter(Boolean), { tools: true });
      if (preferred && preferred !== current) set(preferred);
      else if (!preferred && !current) set(defaultAgentModel());
    };
    const p = (useCodeStore as any).persist;
    if (!p?.hasHydrated || p.hasHydrated()) {
      applyDefault();
      return;
    }
    return p.onFinishHydration(applyDefault);
  }, [snapshot, env]);

  React.useEffect(() => {
    if (atBottom) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [trace, atBottom]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 60);
  }

  function submit() {
    const g = goal.trim();
    if (!g || status === "booting") return;
    setGoal("");
    setAtBottom(true);
    // Typing during a run steers it instead of being blocked.
    if (running) store.queueSteering(g);
    else store.runTask(g, keyHeaders);
  }

  function pickMention(path: string) {
    if (!mention) return;
    const next = `${goal.slice(0, mention.start)}@${path} ${goal.slice(caret)}`;
    setGoal(next);
    const pos = mention.start + path.length + 2;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  }

  const model = getModelById(modelId);
  const ready = status === "ready" || status === "fallback";

  return (
    <div className="flex h-full w-full flex-col bg-surface/40">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-action text-action-foreground">
          <AtlasMark size={16} />
        </span>
        <div className="min-w-0 leading-tight">
          <p className="text-sm font-semibold">Agent</p>
          <p className="truncate text-2xs text-muted-foreground" title={bootNote}>
            {status === "booting" && "Starting the workspace…"}
            {(status === "ready" || status === "fallback") && bootNote}
            {status === "error" && `Could not start: ${bootNote}`}
            {status === "missing" && bootNote}
            {status === "idle" && "Starting…"}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {running ? (
            <Badge variant="primary">
              <Loader2 className="size-3 animate-spin" /> working
            </Badge>
          ) : status === "booting" ? (
            <Badge variant="outline">
              <Loader2 className="size-3 animate-spin" /> starting
            </Badge>
          ) : status === "fallback" ? (
            <Badge variant="outline" className="text-amber">
              limited
            </Badge>
          ) : ready ? (
            <Badge variant="success">
              <Check className="size-3" /> ready
            </Badge>
          ) : null}
          {checkpoints.length > 0 && (
            <Popover open={cpOpen} onOpenChange={setCpOpen}>
              <PopoverTrigger asChild>
                <button
                  title="Checkpoints: rewind code or conversation"
                  aria-label="Checkpoints"
                  className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                >
                  <History className="size-4" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-2">
                <p className="mb-1 px-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">Rewind to before…</p>
                <p className="mb-1.5 px-1 text-2xs text-muted-foreground">
                  A checkpoint is taken at the start of every turn.
                </p>
                <div className="max-h-72 space-y-0.5 overflow-y-auto">
                  {checkpoints.map((cp) => {
                    const sameChat = !cp.sessionId || cp.sessionId === sessionId;
                    const inChat = sameChat && trace.some((e) => e.id === cp.turnId);
                    const go = (what: "code" | "conversation" | "both") => {
                      void store.rewind(cp.id, what);
                      setCpOpen(false);
                    };
                    return (
                      <div key={cp.id} className="rounded-lg px-2 py-1.5 hover:bg-surface-2/60">
                        <p className="truncate text-xs">{cp.label}</p>
                        <div className="mt-1 flex items-center gap-1">
                          <span className="mr-auto text-2xs text-muted-foreground">{timeAgo(cp.ts)}</span>
                          <RewindButton disabled={running} onClick={() => go("code")} title="Put the files back as they were">
                            Code
                          </RewindButton>
                          {inChat && (
                            <>
                              <RewindButton disabled={running} onClick={() => go("conversation")} title="Cut the conversation back; files stay">
                                Chat
                              </RewindButton>
                              <RewindButton disabled={running} onClick={() => go("both")} title="Files and conversation">
                                Both
                              </RewindButton>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
          )}
          <Popover open={sessOpen} onOpenChange={setSessOpen}>
            <PopoverTrigger asChild>
              <button
                title="Conversations in this project"
                aria-label="Conversations"
                className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <MessagesSquare className="size-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-2">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">Conversations</p>
                <button
                  disabled={running}
                  onClick={() => {
                    store.clearConversation();
                    setSessOpen(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:border-action/40 hover:text-foreground disabled:opacity-40"
                >
                  <Plus className="size-3" /> New
                </button>
              </div>
              <div className="max-h-64 space-y-0.5 overflow-y-auto">
                {sessions.length === 0 && (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    None yet. Conversations save automatically after each turn.
                  </p>
                )}
                {sessions.map((s) => (
                  <SessionRow
                    key={s.id}
                    session={s}
                    active={s.id === sessionId}
                    disabled={running}
                    onOpen={() => {
                      void store.openSession(s.id);
                      setSessOpen(false);
                    }}
                    onRename={(name) => store.renameSession(s.id, name)}
                    onDelete={() => store.deleteSession(s.id)}
                  />
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <button
            title="Agent settings: permissions, hooks, checks and review"
            aria-label="Agent settings"
            onClick={() => setConfigOpen(true)}
            className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
          >
            <Settings2 className="size-4" />
          </button>
          {trace.length > 0 && !running && (
            <>
              <button
                title="Hand off: start fresh, seeded with a resume brief (also copied)"
                aria-label="Hand off conversation"
                onClick={() => {
                  const brief = store.handoff();
                  navigator.clipboard?.writeText(brief).catch(() => {});
                }}
                className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <ArrowRightLeft className="size-4" />
              </button>
              <button
                title="New conversation (files untouched)"
                aria-label="New conversation"
                onClick={store.clearConversation}
                className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <Trash2 className="size-4" />
              </button>
            </>
          )}
        </div>
      </div>
      <ConfigDialog open={configOpen} onOpenChange={setConfigOpen} />

      {running && (
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-2xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          <span>Working</span>
          <span className="ml-auto tabular-nums">
            {runTokens > 0 && `${(runTokens / 1000).toFixed(1)}k tokens · `}
            {runCostUsd < 0.01 ? `$${runCostUsd.toFixed(4)}` : `$${runCostUsd.toFixed(2)}`}
          </span>
        </div>
      )}

      {todos.length > 0 && <Checklist todos={todos} running={running} />}

      {/* Timeline */}
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {trace.length === 0 && (
          <div className="flex flex-col items-center gap-3 pt-12 text-center">
            <AtlasMark size={32} />
            <p className="max-w-[260px] text-sm text-muted-foreground">
              The agent reads, edits and runs this project, then runs its checks before it says it is done.
            </p>
            <div className="space-y-1.5 text-left">
              {["/init", "Run the tests and fix anything that fails", "Explain how this project is structured"].map((s) => (
                <button
                  key={s}
                  onClick={() => setGoal(s)}
                  className="block w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-action/40 hover:text-foreground"
                >
                  {s === "/init" ? "/init: write ATLAS.md, the project's notes for the agent" : s}
                </button>
              ))}
            </div>
          </div>
        )}

        {trace.map((ev) => (
          <TraceRow key={ev.seq} ev={ev} />
        ))}
      </div>

      {pendingChangeSet && !running && <ChangeSetReview changeSet={pendingChangeSet} onResolve={store.resolveChangeSet} />}

      {pendingPlan && <PlanCard plan={pendingPlan.plan} onResolve={store.resolvePlan} />}

      {pendingQuestion && (
        <QuestionCard question={pendingQuestion.question} options={pendingQuestion.options} onAnswer={store.answerQuestion} />
      )}

      {pendingApproval && (
        <div role="alert" className="border-t border-amber/30 bg-amber/10 px-3 py-2.5">
          <div className="flex items-start gap-2">
            <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-amber" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium">
                The agent wants to run <code>{pendingApproval.name}</code>
              </p>
              <pre className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-all rounded-lg bg-surface/80 p-2 font-mono text-2xs text-muted-foreground">
                {formatArgs(pendingApproval.args)}
              </pre>
              <div className="mt-2 flex gap-1.5">
                <Button size="sm" variant="primary" onClick={() => store.resolveApproval(true)}>
                  Allow once
                </Button>
                <Button size="sm" variant="secondary" onClick={() => store.resolveApproval(true, true)}>
                  Always allow {pendingApproval.name}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => store.resolveApproval(false)}>
                  Deny
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-border p-3">
        {(slashMatches.length > 0 || mentionMatches.length > 0) && !running && (
          <div className="mb-2 max-h-56 overflow-y-auto rounded-xl border border-border bg-surface">
            {slashMatches.map((t) => (
              <button
                key={t.command}
                onClick={() => setGoal(t.command + " ")}
                className="flex w-full items-start gap-2 border-b border-border/50 px-3 py-1.5 text-left last:border-0 hover:bg-surface-2/60"
              >
                <code className="shrink-0 text-xs text-action">{t.command}</code>
                <span className="min-w-0 truncate text-2xs text-muted-foreground">{t.description}</span>
              </button>
            ))}
            {mentionMatches.map((p) => (
              <button
                key={p}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickMention(p);
                }}
                className="block w-full truncate border-b border-border/50 px-3 py-1.5 text-left font-mono text-xs last:border-0 hover:bg-surface-2/60"
              >
                @{p}
              </button>
            ))}
          </div>
        )}
        <div className="rounded-xl border border-border bg-surface-2/50 p-2.5 focus-within:border-action/40">
          <textarea
            ref={inputRef}
            value={goal}
            onChange={(e) => {
              setGoal(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
            onKeyDown={(e) => {
              if (e.key === "Tab" && mentionMatches.length) {
                e.preventDefault();
                pickMention(mentionMatches[0]);
                return;
              }
              if (e.key === "Escape" && running) {
                e.preventDefault();
                store.stop();
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            className="w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
            placeholder={
              running
                ? "Add something for the agent; it joins at the next step (Enter). Esc stops."
                : mode === "plan"
                  ? "Describe the goal; the agent investigates and proposes a plan…"
                  : "Describe a change, or @mention a file. / for commands"
            }
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <ModeSelect mode={mode} onChange={store.setMode} disabled={running} />
              <ModelPicker
                value={modelId}
                onChange={store.setModelId}
                require={{ tools: true }}
                disabled={running}
                className="h-8 max-w-[12rem] text-xs"
              />
            </div>
            {running ? (
              <div className="flex items-center gap-1.5">
                {goal.trim() && (
                  <Button variant="secondary" size="sm" onClick={submit} title="Send to the agent at its next step">
                    <MessagesSquare className="size-3.5" /> Add
                  </Button>
                )}
                <Button variant="danger" size="sm" onClick={store.stop}>
                  <Square className="size-3.5" /> Stop
                </Button>
              </div>
            ) : (
              <Button variant="primary" size="sm" onClick={submit} disabled={!goal.trim() || !ready || !model}>
                <Play className="size-3.5" /> Run
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function RewindButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className="rounded-md border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:border-action/40 hover:text-foreground disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** Pretty-print raw tool-call JSON for the approval card. */
function formatArgs(argsJson: string): string {
  try {
    const v = JSON.parse(argsJson);
    if (v && typeof v.command === "string") return v.command;
    return JSON.stringify(v, null, 1).slice(0, 1200);
  } catch {
    return argsJson.slice(0, 1200) || "(no arguments)";
  }
}

function SessionRow({
  session,
  active,
  disabled,
  onOpen,
  onRename,
  onDelete,
}: {
  session: CodeSessionMeta;
  active: boolean;
  disabled?: boolean;
  onOpen: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [name, setName] = React.useState(session.name);

  if (editing) {
    return (
      <div className="px-2 py-1">
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onRename(name);
              setEditing(false);
            }
            if (e.key === "Escape") setEditing(false);
          }}
          onBlur={() => setEditing(false)}
          className="h-6 w-full rounded border border-border bg-surface px-1.5 text-xs outline-none focus:border-action/40"
        />
      </div>
    );
  }

  return (
    <div className={cn("group flex items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-surface-2/60", active && "bg-surface-2/60")}>
      <button disabled={disabled} onClick={onOpen} className="min-w-0 flex-1 text-left disabled:opacity-60">
        <p className="truncate text-xs">{session.name}</p>
        <p className="text-2xs text-muted-foreground">{timeAgo(session.updatedAt)}</p>
      </button>
      <button
        title="Rename"
        aria-label="Rename conversation"
        onClick={() => {
          setName(session.name);
          setEditing(true);
        }}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-surface-3 hover:text-foreground group-hover:opacity-100"
      >
        <Pencil className="size-3" />
      </button>
      <button
        title="Delete conversation"
        aria-label="Delete conversation"
        onClick={onDelete}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-surface-3 hover:text-danger group-hover:opacity-100"
      >
        <Trash2 className="size-3" />
      </button>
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
            <span className="font-normal text-muted-foreground">
              · {ev.status === "approved" ? "approved" : "sent back"}
            </span>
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
          {ev.status === "reverted" ? "Reverted" : "Kept"} the changes from &ldquo;{ev.label}&rdquo;
          {ev.status === "applied" ? " (rejected hunks put back)" : ""}.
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
