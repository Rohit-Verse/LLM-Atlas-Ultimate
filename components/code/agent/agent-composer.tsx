"use client";

import * as React from "react";
import { MessagesSquare, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModelPicker } from "@/components/catalog/model-picker";
import { ModeSelect } from "@/components/code/turn-widgets";
import { CODE_COMMANDS, useCodeStore } from "@/lib/store/code-store";
import { TASK_TEMPLATES } from "@/lib/engine/templates";
import { getModelById } from "@/lib/catalog";

const SLASH = [
  ...CODE_COMMANDS.map((c) => ({ command: c.command, description: c.description })),
  ...TASK_TEMPLATES.map((t) => ({ command: t.command, description: t.description })),
];

/** The `@path` being typed at the caret, if any. */
function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([\w./-]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

/**
 * The message box: slash commands, `@file` suggestions, the permission mode
 * and the model. While the agent works, what is typed joins its next step.
 */
export function AgentComposer({ keyHeaders, onSent }: { keyHeaders: Record<string, string>; onSent: () => void }) {
  const status = useCodeStore((s) => s.status);
  const running = useCodeStore((s) => s.running);
  const modelId = useCodeStore((s) => s.modelId);
  const mode = useCodeStore((s) => s.mode);
  const paths = useCodeStore((s) => s.paths);
  const composerDraft = useCodeStore((s) => s.composerDraft);
  const [goal, setGoal] = React.useState("");
  const [caret, setCaret] = React.useState(0);
  const [pick, setPick] = React.useState(0);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const store = useCodeStore.getState();

  const slashQuery = /^\/[a-z-]*$/i.test(goal.trim()) ? goal.trim().toLowerCase() : null;
  const slashMatches = slashQuery ? SLASH.filter((t) => t.command.startsWith(slashQuery)) : [];
  const mention = mentionAt(goal, caret);
  const mentionMatches = mention ? paths.filter((p) => p.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 8) : [];
  const suggestions = slashMatches.length ? slashMatches.length : mentionMatches.length;

  React.useEffect(() => setPick(0), [slashQuery, mention?.query]);

  // A conversation rewind hands the rewound message back to the composer.
  React.useEffect(() => {
    if (composerDraft === null) return;
    const d = useCodeStore.getState().takeComposerDraft();
    if (d) {
      setGoal(d);
      inputRef.current?.focus();
    }
  }, [composerDraft]);

  const ready = status === "ready" || status === "fallback";

  function submit() {
    const g = goal.trim();
    if (!g || !ready) return;
    setGoal("");
    onSent();
    if (running) store.queueSteering(g);
    else void store.runTask(g, keyHeaders);
  }

  function pickMention(path: string) {
    if (!mention) return;
    setGoal(`${goal.slice(0, mention.start)}@${path} ${goal.slice(caret)}`);
    const pos = mention.start + path.length + 2;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  }

  function choose(i: number) {
    if (slashMatches.length) setGoal(`${slashMatches[i].command} `);
    else if (mentionMatches.length) pickMention(mentionMatches[i]);
  }

  return (
    <div className="border-t border-border p-3">
      {suggestions > 0 && !running && (
        <div role="listbox" className="mb-2 max-h-56 overflow-y-auto rounded-xl border border-border bg-surface">
          {slashMatches.map((t, i) => (
            <button
              key={t.command}
              role="option"
              aria-selected={i === pick}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
              className={`flex w-full items-start gap-2 border-b border-border/50 px-3 py-1.5 text-left last:border-0 ${i === pick ? "bg-surface-2" : "hover:bg-surface-2/60"}`}
            >
              <code className="shrink-0 text-xs text-action">{t.command}</code>
              <span className="min-w-0 truncate text-2xs text-muted-foreground">{t.description}</span>
            </button>
          ))}
          {!slashMatches.length &&
            mentionMatches.map((p, i) => (
              <button
                key={p}
                role="option"
                aria-selected={i === pick}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(i);
                }}
                className={`block w-full truncate border-b border-border/50 px-3 py-1.5 text-left font-mono text-xs last:border-0 ${i === pick ? "bg-surface-2" : "hover:bg-surface-2/60"}`}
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
          aria-label="Message to the agent"
          onChange={(e) => {
            setGoal(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
          onKeyDown={(e) => {
            if (suggestions && !running) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setPick((p) => (p + (e.key === "ArrowDown" ? 1 : suggestions - 1)) % suggestions);
                return;
              }
              if (e.key === "Tab" || (e.key === "Enter" && mentionMatches.length && !slashMatches.length)) {
                e.preventDefault();
                choose(pick);
                return;
              }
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
            <Button variant="primary" size="sm" onClick={submit} disabled={!goal.trim() || !ready || !getModelById(modelId)}>
              <Play className="size-3.5" /> Run
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
