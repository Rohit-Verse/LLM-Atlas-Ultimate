"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, CircleX, Eraser, RotateCw, Square } from "lucide-react";
import { useCodeStore } from "@/lib/store/code-store";
import { XtermTerminal } from "@/components/code/xterm-terminal";
import { cn, timeAgo } from "@/lib/utils";

type Tab = "terminal" | "problems" | "processes";

/** Terminal, Problems and background processes, under the editor. */
export function BottomPanel({
  collapsed,
  onToggleCollapsed,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const [tab, setTab] = React.useState<Tab>("terminal");
  const problems = useCodeStore((s) => s.problems);
  const shells = useCodeStore((s) => s.shells);
  const shellState = useCodeStore((s) => s.shellState);
  const running = shells.filter((s) => s.status === "running");

  // New problems are worth seeing: switch to them when a check fails.
  const prevCount = React.useRef(0);
  React.useEffect(() => {
    if (problems.length > 0 && prevCount.current === 0) setTab("problems");
    prevCount.current = problems.length;
  }, [problems.length]);

  const pick = (t: Tab) => {
    setTab(t);
    if (collapsed) onToggleCollapsed();
  };

  return (
    <div className="flex h-full flex-col bg-code">
      {/* h-8 exactly, so the collapsed drawer height is arithmetic. */}
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-2" onDoubleClick={onToggleCollapsed}>
        <TabButton active={tab === "terminal"} onClick={() => pick("terminal")}>
          Terminal
        </TabButton>
        <TabButton active={tab === "problems"} onClick={() => pick("problems")}>
          Problems
          {problems.length > 0 && <span className="rounded-full bg-danger/15 px-1.5 text-danger tabular-nums">{problems.length}</span>}
        </TabButton>
        <TabButton active={tab === "processes"} onClick={() => pick("processes")}>
          Processes
          {running.length > 0 && <span className="rounded-full bg-surface-3 px-1.5 tabular-nums">{running.length}</span>}
        </TabButton>
        <div className="ml-auto flex items-center gap-0.5">
          {tab === "terminal" && (
            <>
              <IconButton title="Clear" onClick={() => useCodeStore.getState().clearTerminal()}>
                <Eraser className="size-3.5" />
              </IconButton>
              {shellState !== "unavailable" && (
                <IconButton title="New shell" onClick={() => void useCodeStore.getState().restartShell()}>
                  <RotateCw className="size-3.5" />
                </IconButton>
              )}
            </>
          )}
          <IconButton
            title={collapsed ? "Expand panel (Ctrl+J)" : "Collapse panel (Ctrl+J)"}
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
          >
            {collapsed ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </IconButton>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {/* Kept mounted so the shell and its screen survive a tab switch. */}
        <div className={cn("absolute inset-0", tab !== "terminal" && "invisible")}>
          <XtermTerminal visible={tab === "terminal" && !collapsed} />
        </div>
        {tab === "problems" && <ProblemsList />}
        {tab === "processes" && <ProcessList />}
      </div>
    </div>
  );
}

function TabButton({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      onDoubleClick={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-2xs font-medium uppercase tracking-wider",
        active ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function IconButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      aria-label={rest.title}
      onDoubleClick={(e) => e.stopPropagation()}
      className="grid size-6 place-items-center rounded-md text-muted-foreground/70 hover:bg-surface-2 hover:text-foreground"
    >
      {children}
    </button>
  );
}

function ProblemsList() {
  const problems = useCodeStore((s) => s.problems);
  if (!problems.length) {
    return (
      <p className="absolute inset-0 overflow-y-auto p-3 text-xs text-muted-foreground">
        No problems. When one of the project&rsquo;s checks fails, the lines it points at are listed here.
      </p>
    );
  }
  return (
    <ul className="absolute inset-0 overflow-y-auto py-1 text-xs">
      {problems.map((p, i) => (
        <li key={i}>
          <button
            onClick={() => void useCodeStore.getState().openFile(p.file, p.line)}
            className="flex w-full items-start gap-2 px-3 py-1 text-left hover:bg-surface-2/60"
          >
            <CircleX className="mt-0.5 size-3.5 shrink-0 text-danger" />
            <span className="min-w-0 flex-1">
              <span className="break-words">{p.message}</span>
              <span className="ml-2 font-mono text-2xs text-muted-foreground">
                {p.file}:{p.line}
                {p.column ? `:${p.column}` : ""} · {p.source}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ProcessList() {
  const shells = useCodeStore((s) => s.shells);
  if (!shells.length) {
    return (
      <p className="absolute inset-0 overflow-y-auto p-3 text-xs text-muted-foreground">
        Nothing running in the background. Dev servers and watchers the agent starts appear here.
      </p>
    );
  }
  return (
    <ul className="absolute inset-0 overflow-y-auto py-1 text-xs">
      {[...shells].reverse().map((s) => (
        <li key={s.id} className="flex items-center gap-2 px-3 py-1">
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              s.status === "running" ? "bg-success" : s.status === "killed" ? "bg-muted-foreground" : "bg-amber",
            )}
          />
          <code className="min-w-0 flex-1 truncate">{s.command}</code>
          <span className="shrink-0 text-2xs text-muted-foreground">
            {s.status === "running" ? `started ${timeAgo(s.startedAt)}` : s.status === "killed" ? "stopped" : `exited ${s.exitCode}`}
          </span>
          {s.status === "running" && (
            <button
              onClick={() => useCodeStore.getState().killShell(s.id)}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:border-danger/40 hover:text-danger"
            >
              <Square className="size-2.5" /> Stop
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
