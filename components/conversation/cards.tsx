"use client";

/**
 * What waits on the person, above the message box: a call to allow, a
 * question, a plan. One look for all of them, in Chat and in Code. While one
 * is open, what is typed in the message box is the answer to it.
 */

import * as React from "react";
import { Check, ChevronDown, Circle, CircleDot, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible } from "@/components/ui/collapsible";
import { Markdown } from "@/components/markdown";
import { usePlanText } from "@/lib/plan/draft";
import { cn } from "@/lib/utils";

export function Card({ children, label, className }: { children: React.ReactNode; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("mb-2 rounded-2xl border border-border bg-surface p-3.5 shadow-[0_2px_12px_-4px_rgb(0_0_0/0.18)]", className)}>
      {children}
    </div>
  );
}

/** Number keys pick, while nothing is being typed. */
function useNumberKeys(count: number, pick: (i: number) => void) {
  const latest = React.useRef(pick);
  latest.current = pick;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const i = Number(e.key) - 1;
      if (!(i >= 0 && i < count)) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && (t as HTMLInputElement).value))) return;
      e.preventDefault();
      latest.current(i);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count]);
}

const Key = ({ children }: { children: React.ReactNode }) => (
  <kbd className="ml-1.5 hidden rounded border border-current/25 px-1 text-2xs font-normal opacity-70 sm:inline">{children}</kbd>
);

/** "Atlas wants to run npm install". */
export function ApprovalCard({
  title,
  detail,
  note,
  always,
  more = 0,
  onAnswer,
}: {
  title: React.ReactNode;
  /** The command, or the arguments. */
  detail?: string;
  note?: React.ReactNode;
  /** What "always" would allow. Missing when it is never offered. */
  always?: string;
  /** How many more are waiting. */
  more?: number;
  onAnswer: (allow: boolean, always?: boolean) => void;
}) {
  const choices: [boolean, boolean?][] = always ? [[true], [true, true], [false]] : [[true], [false]];
  useNumberKeys(choices.length, (i) => onAnswer(...choices[i]));
  return (
    <Card label="Permission needed">
      <div role="alert" className="text-sm font-medium text-foreground">
        {title}
      </div>
      {detail && (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-code px-3 py-2 font-mono text-xs leading-relaxed text-foreground/90">{detail}</pre>
      )}
      {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" onClick={() => onAnswer(true)}>
          Allow once <Key>1</Key>
        </Button>
        {always && (
          <Button size="sm" variant="secondary" className="max-w-full" onClick={() => onAnswer(true, true)}>
            <span className="truncate">{always}</span> <Key>2</Key>
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => onAnswer(false)}>
          Deny <Key>{always ? 3 : 2}</Key>
        </Button>
        {more > 0 && <span className="ml-auto text-xs text-muted-foreground">{more} more waiting</span>}
      </div>
    </Card>
  );
}

/** A question with its suggested answers. Any other answer is typed in the message box. */
export function QuestionCard({
  question,
  options,
  onAnswer,
  onSkip,
}: {
  question: string;
  options?: string[];
  onAnswer: (a: string) => void;
  onSkip?: () => void;
}) {
  const list = options ?? [];
  useNumberKeys(list.length, (i) => onAnswer(list[i]));
  return (
    <Card label="Question">
      <div className="flex items-start gap-3">
        <div role="alert" className="min-w-0 flex-1 text-sm font-medium text-foreground">
          {question}
        </div>
        {onSkip && (
          <Button size="sm" variant="ghost" className="-mr-1.5 -mt-1.5" onClick={onSkip}>
            Skip
          </Button>
        )}
      </div>
      {list.length > 0 && (
        <ul className="mt-2.5 divide-y divide-border overflow-hidden rounded-xl border border-border">
          {list.map((o, i) => (
            <li key={o}>
              <button
                type="button"
                onClick={() => onAnswer(o)}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-foreground/90 transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
              >
                <span className="grid size-5 shrink-0 place-items-center rounded-md bg-surface-2 text-2xs text-muted-foreground">{i + 1}</span>
                <span className="min-w-0">{o}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground">{list.length ? "Or type another answer below." : "Type your answer below."}</p>
    </Card>
  );
}

/** A plan waiting for a yes. */
export function PlanCard({
  plan,
  onApprove,
  onOpen,
  shown,
  onKeepPlanning,
  choices,
}: {
  plan: string;
  /** The first is the main one. */
  choices: { label: string; value: string }[];
  /** With the plan as the person left it. */
  onApprove: (value: string, plan: string) => void;
  onKeepPlanning: () => void;
  /** Read it in a pane of its own. */
  onOpen?: () => void;
  /** It is on screen there. */
  shown?: boolean;
}) {
  const [text] = usePlanText(plan);
  useNumberKeys(choices.length, (i) => onApprove(choices[i].value, text));
  return (
    <Card label="Plan approval">
      <div className="mb-2 flex items-center gap-2">
        <p role="alert" className="flex-1 text-sm font-medium text-foreground">
          Here is the plan. Start?
        </p>
        {onOpen && !shown && (
          <Button size="sm" variant="ghost" className="-my-1.5 -mr-1.5" onClick={onOpen}>
            Open plan
          </Button>
        )}
      </div>
      {!shown && (
        <div className="prose-atlas mb-3 max-h-[38vh] overflow-y-auto rounded-xl bg-surface-2/60 px-3.5 py-2.5 text-sm">
          <Markdown>{text}</Markdown>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {choices.map((c, i) => (
          <Button key={c.value} size="sm" variant={i === 0 ? "primary" : "secondary"} onClick={() => onApprove(c.value, text)}>
            {c.label} <Key>{i + 1}</Key>
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onKeepPlanning}>
          Keep planning
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Want something different? Type it below and the plan is changed first.</p>
    </Card>
  );
}

export interface ChecklistItem {
  text: string;
  state: "todo" | "doing" | "done" | "failed";
}

/**
 * The agent's own list: one line with how far it is and what it is on, which
 * opens into the whole of it.
 */
export function Checklist({ items, className }: { items: ChecklistItem[]; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const done = items.filter((i) => i.state === "done").length;
  const now = items.find((i) => i.state === "doing");
  // One that is done says nothing about what comes next.
  if (done === items.length) return null;
  return (
    <div className={cn("mb-2 rounded-2xl border border-border bg-surface", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 rounded-2xl px-3.5 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span className="tnum shrink-0 text-xs text-muted-foreground">
          {done} of {items.length}
        </span>
        <span className="min-w-0 flex-1 truncate text-foreground/90">{(now ?? items.find((i) => i.state !== "done"))?.text}</span>
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      <Collapsible open={open}>
        <ChecklistItems items={items} className="max-h-56 overflow-y-auto px-3.5 pb-3" />
      </Collapsible>
    </div>
  );
}

export function ChecklistItems({ items, className }: { items: ChecklistItem[]; className?: string }) {
  return (
    <ol className={cn("space-y-1.5", className)}>
      {items.map((t, i) => (
        <li key={i} className="flex items-start gap-2.5 text-sm">
          {t.state === "done" ? (
            <Check aria-label="Done" className="mt-0.5 size-4 shrink-0 text-success" />
          ) : t.state === "doing" ? (
            <CircleDot aria-label="Doing now" className="mt-0.5 size-4 shrink-0 text-action" />
          ) : t.state === "failed" ? (
            <X aria-label="Failed" className="mt-0.5 size-4 shrink-0 text-danger" />
          ) : (
            <Circle aria-label="To do" className="mt-0.5 size-4 shrink-0 text-faint" />
          )}
          <span className={cn("min-w-0", t.state === "done" && "text-muted-foreground", t.state === "doing" && "font-medium")}>{t.text}</span>
        </li>
      ))}
    </ol>
  );
}
