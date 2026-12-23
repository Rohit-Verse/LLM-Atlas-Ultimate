"use client";

import * as React from "react";
import { Bot, FileDiff, Loader2, ShieldQuestion } from "lucide-react";
import { AtlasMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Checklist, PlanCard, QuestionCard } from "@/components/code/turn-widgets";
import { AgentHeader } from "@/components/code/agent/agent-header";
import { AgentTimeline } from "@/components/code/agent/agent-timeline";
import { AgentComposer } from "@/components/code/agent/agent-composer";
import { useShallow } from "zustand/react/shallow";
import { useCodeStore, type UiEvent } from "@/lib/store/code-store";
import { commandRules } from "@/lib/code/engine/permissions";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { getModelById } from "@/lib/catalog";
import { firstPickable } from "@/lib/catalog/picker";
import { defaultAgentModel } from "@/lib/catalog/defaults";
import { cn } from "@/lib/utils";

/**
 * The agent: its conversation, with the checklist pinned above it, the cards
 * that wait on you (approval, plan, question) below it, and the composer.
 */
export function AgentPanel({ keyHeaders, onReview }: { keyHeaders: Record<string, string>; onReview: () => void }) {
  const trace = useCodeStore((s) => s.trace);
  const running = useCodeStore((s) => s.running);
  const todos = useCodeStore((s) => s.todos);
  const pendingPlan = useCodeStore((s) => s.pendingPlan);
  const pendingApproval = useCodeStore((s) => s.pendingApproval);
  const pendingQuestion = useCodeStore((s) => s.pendingQuestion);
  const changeCount = useCodeStore((s) => Object.keys(s.changedMap).length);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = React.useState(true);
  const snapshot = useCatalogSnapshot();
  const env = useRouteEnv();
  const store = useCodeStore.getState();

  // Default the model to the first free tool-capable one, but only once the
  // persisted store has rehydrated, so a saved choice is never clobbered.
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

  return (
    <div className="flex h-full w-full flex-col bg-surface/40">
      <AgentHeader />
      {running && <RunStatus />}
      <SubagentLanes />
      {todos.length > 0 && <Checklist todos={todos} running={running} />}

      <div
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 60);
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
      >
        {trace.length === 0 ? <EmptyState /> : <AgentTimeline trace={trace} />}
      </div>

      {changeCount > 0 && !running && (
        <div className="flex items-center gap-2 border-t border-border bg-surface/60 px-3 py-2 text-xs">
          <FileDiff className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="flex-1">
            {changeCount} file{changeCount === 1 ? "" : "s"} changed in this session
          </span>
          <Button size="sm" variant="secondary" onClick={onReview}>
            Review changes
          </Button>
        </div>
      )}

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
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button size="sm" variant="primary" onClick={() => store.resolveApproval(true)}>
                  Allow once
                </Button>
                {!isPush(pendingApproval) && (
                  <Button size="sm" variant="secondary" onClick={() => store.resolveApproval(true, true)}>
                    {alwaysLabel(pendingApproval)}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => store.resolveApproval(false)}>
                  Deny
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <AgentComposer keyHeaders={keyHeaders} onSent={() => setAtBottom(true)} />
    </div>
  );
}

/** Spend and how full the model's context is, while a turn runs. */
function RunStatus() {
  const runCostUsd = useCodeStore((s) => s.runCostUsd);
  const runTokens = useCodeStore((s) => s.runTokens);
  const contextChars = useCodeStore((s) => s.contextChars);
  const modelId = useCodeStore((s) => s.modelId);
  const ctxWindow = getModelById(modelId)?.contextWindow ?? 0;
  const used = ctxWindow ? Math.min(1, contextChars / 4 / ctxWindow) : 0;
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-2xs text-muted-foreground">
      <Loader2 className="size-3 animate-spin" />
      <span>Working</span>
      {ctxWindow > 0 && contextChars > 0 && (
        <span className="flex items-center gap-1.5" title={`About ${Math.round(contextChars / 4000)}k of ${Math.round(ctxWindow / 1000)}k tokens of context`}>
          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-3">
            <span
              className={cn("block h-full rounded-full", used > 0.8 ? "bg-danger" : used > 0.6 ? "bg-amber" : "bg-muted-foreground")}
              style={{ width: `${Math.max(2, used * 100)}%` }}
            />
          </span>
          {Math.round(used * 100)}% context
        </span>
      )}
      <span className="ml-auto tabular-nums">
        {runTokens > 0 && `${(runTokens / 1000).toFixed(1)}k tokens · `}
        {runCostUsd < 0.01 ? `$${runCostUsd.toFixed(4)}` : `$${runCostUsd.toFixed(2)}`}
      </span>
    </div>
  );
}

/** Sub-agents working right now, one lane each, with what each is doing. */
function SubagentLanes() {
  // Shallow: the filter makes a new array on every store change.
  const lanes = useCodeStore(
    useShallow((s) => s.events.filter((e) => e.kind === "tool" && e.name === "task" && e.status === "running")),
  ) as Extract<UiEvent, { kind: "tool" }>[];
  if (!lanes.length) return null;
  return (
    <div className="space-y-1 border-b border-border px-3 py-2">
      <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
        {lanes.length} sub-agent{lanes.length === 1 ? "" : "s"} working
      </p>
      {lanes.map((l) => {
        let label = "explorer";
        let what = "";
        try {
          const a = JSON.parse(l.args || "{}");
          label = a.subagent_type || "explorer";
          what = a.description || a.prompt || "";
        } catch {
          /* partial arguments */
        }
        return (
          <div key={l.id} className="flex items-center gap-2 text-xs">
            <Bot className="size-3.5 shrink-0 text-action" />
            <span className="shrink-0 font-medium capitalize">{label}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{l.display || what}</span>
          </div>
        );
      })}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center gap-3 pt-12 text-center">
      <AtlasMark size={32} />
      <p className="max-w-[260px] text-sm text-muted-foreground">
        The agent reads, edits and runs this project, then runs its checks before it says it is done.
      </p>
      <div className="space-y-1.5 text-left text-xs text-muted-foreground">
        <p>
          <code className="text-action">/init</code> writes ATLAS.md, the project&rsquo;s notes for the agent.
        </p>
        <p>
          <code className="text-action">@file</code> attaches a file to your message.
        </p>
        <p>Plan mode investigates first and asks before changing anything.</p>
      </div>
    </div>
  );
}

/** A push asks every time, so it offers no "always". */
function isPush(p: { name: string; args: string }): boolean {
  if (p.name !== "git") return false;
  try {
    return JSON.parse(p.args).args?.[0] === "push";
  } catch {
    return false;
  }
}

/** What "always" would allow: a family of commands, or the whole tool. */
function alwaysLabel(p: { name: string; args: string }): string {
  if (p.name !== "bash") return `Always allow ${p.name}`;
  try {
    const rule = commandRules(String(JSON.parse(p.args).command ?? "")).join(", ");
    return `Always allow ${rule.slice(5, -3)} …`;
  } catch {
    return "Always allow this command";
  }
}

/** Pretty-print raw tool-call JSON for the approval card. */
function formatArgs(argsJson: string): string {
  try {
    const v = JSON.parse(argsJson);
    if (v && typeof v.command === "string") return v.command;
    if (v && Array.isArray(v.args)) return `git ${v.args.join(" ")}`;
    return JSON.stringify(v, null, 1).slice(0, 1200);
  } catch {
    return argsJson.slice(0, 1200) || "(no arguments)";
  }
}
