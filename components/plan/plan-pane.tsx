"use client";

import * as React from "react";
import { Check, Circle, CircleDot, ListChecks, MessageSquarePlus, Pencil } from "lucide-react";
import { CommentBox } from "@/components/changes/comment-box";
import type { ChecklistItem } from "@/components/conversation/cards";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { usePlanText } from "@/lib/plan/draft";
import { partsOf, statesOf, type StepState } from "@/lib/plan/steps";
import { cn } from "@/lib/utils";
import { ofPlan, type PointedAt } from "@/lib/workbench/context";

export interface PlanPaneProps {
  plan: string | null;
  /** It waits for a yes. */
  waiting: boolean;
  /** The conversation is not beside it, and so neither is the card that asks for the yes. */
  alone: boolean;
  /** The checklist of the work on it. */
  items: readonly ChecklistItem[];
  choices: { label: string; value: string }[];
  onApprove: (value: string, plan: string) => void;
  onKeepPlanning: () => void;
  onPoint: (what: PointedAt) => void;
}

/** The plan, in a place of its own: to read, to change before the yes, to comment on, and to see how far it is. */
export function PlanPane({ plan, ...rest }: PlanPaneProps) {
  if (!plan) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-sm text-muted-foreground">
        <ListChecks className="size-6 opacity-50" aria-hidden />
        <p className="max-w-xs">There is no plan yet. Switch on “Plan first” in the message box, and Atlas shows you what it means to do before it does it.</p>
      </div>
    );
  }
  return <Plan key={plan} plan={plan} {...rest} />;
}

const MARKS: Record<StepState, { icon: typeof Check; label: string; look: string }> = {
  done: { icon: Check, label: "Done", look: "text-success" },
  doing: { icon: CircleDot, label: "Doing now", look: "text-action" },
  todo: { icon: Circle, label: "To do", look: "text-faint" },
};

function Plan({ plan, waiting, alone, items, choices, onApprove, onKeepPlanning, onPoint }: PlanPaneProps & { plan: string }) {
  const [text, setText] = usePlanText(plan);
  const [editing, setEditing] = React.useState(false);
  const shown = waiting ? text : plan;
  const parts = React.useMemo(() => partsOf(shown), [shown]);
  const steps = React.useMemo(() => parts.filter((p) => p.kind === "step").map((p) => p.text), [parts]);
  const states = waiting ? null : statesOf(steps, items);
  let step = 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {editing && waiting ? (
        <textarea
          autoFocus
          value={text}
          aria-label="The plan"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            setEditing(false);
          }}
          className="min-h-0 flex-1 resize-none bg-transparent px-6 py-5 text-sm leading-relaxed text-foreground focus:outline-none"
        />
      ) : (
        <Commentable onPoint={onPoint}>
          {parts.map((p, i) => {
            if (p.kind === "text") {
              return (
                <div key={i} className="prose-atlas my-3 text-sm first:mt-0">
                  <Markdown>{p.text}</Markdown>
                </div>
              );
            }
            const mark = states && MARKS[states[step++]];
            return (
              <div key={i} className="my-1.5 flex gap-3">
                {mark ? (
                  <mark.icon aria-label={mark.label} className={cn("mt-1 size-4 shrink-0", mark.look)} />
                ) : (
                  <span className="tnum mt-0.5 w-4 shrink-0 text-right text-sm text-muted-foreground">{p.number}</span>
                )}
                <div className={cn("prose-atlas min-w-0 flex-1 text-sm", mark === MARKS.done && "text-muted-foreground")}>
                  <Markdown>{p.text}</Markdown>
                </div>
              </div>
            );
          })}
        </Commentable>
      )}
      {waiting && (
        <div className="shrink-0 border-t border-border px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {alone && choices.map((c, i) => (
              <Button key={c.value} size="sm" variant={i === 0 ? "primary" : "secondary"} disabled={!text.trim()} onClick={() => onApprove(c.value, text)}>
                {c.label}
              </Button>
            ))}
            <Button size="sm" variant="secondary" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>
              <Pencil /> {editing ? "Done editing" : "Edit"}
            </Button>
            {alone && (
              <Button size="sm" variant="ghost" onClick={onKeepPlanning}>
                Keep planning
              </Button>
            )}
            <p className="text-xs text-muted-foreground">Select some words to comment on them.</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** Words selected in it can be commented on. */
function Commentable({ children, onPoint }: { children: React.ReactNode; onPoint: (what: PointedAt) => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [picked, setPicked] = React.useState<{ words: string; top: number; left: number } | null>(null);
  const [writing, setWriting] = React.useState(false);

  React.useEffect(() => {
    if (writing) return;
    const look = () => {
      const sel = document.getSelection();
      const el = box.current;
      const words = sel?.toString().trim() ?? "";
      if (!el || !words || !sel?.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return setPicked(null);
      const at = sel.getRangeAt(0).getBoundingClientRect?.();
      const b = el.getBoundingClientRect();
      setPicked({ words, top: (at?.bottom ?? b.top) - b.top + el.scrollTop + 6, left: Math.max(16, Math.min((at?.left ?? b.left) - b.left, b.width - 140)) });
    };
    document.addEventListener("selectionchange", look);
    return () => document.removeEventListener("selectionchange", look);
  }, [writing]);

  const done = () => {
    setWriting(false);
    setPicked(null);
    document.getSelection()?.removeAllRanges();
  };
  return (
    <div ref={box} tabIndex={0} className="relative min-h-0 flex-1 overflow-y-auto px-6 py-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60">
      {children}
      {picked &&
        (writing ? (
          <div className="absolute inset-x-4 z-10 max-w-md" style={{ top: picked.top }}>
            <CommentBox
              needsWords
              about={`“${picked.words.replace(/\s+/g, " ")}”`}
              onCancel={done}
              onAdd={(comment) => {
                onPoint(ofPlan(crypto.randomUUID(), picked.words, comment));
                done();
              }}
            />
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            className="absolute z-10 bg-popover shadow-float hover:bg-surface-2"
            style={{ top: picked.top, left: picked.left }}
            // Pressing it must not take the selection away first.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setWriting(true)}
          >
            <MessageSquarePlus /> Comment
          </Button>
        ))}
    </div>
  );
}
