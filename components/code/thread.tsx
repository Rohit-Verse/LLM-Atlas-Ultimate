"use client";

/** The conversation of an Atlas Code task: what was asked, what was done, what came of it. */

import * as React from "react";
import { CircleAlert, CircleCheck, CircleDashed, FileDiff, History, ListChecks, MousePointerClick, MessageCircleQuestion, ScanSearch } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Collapsible } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { useThreadActions } from "@/components/conversation/actions";
import { Chip } from "@/components/conversation/composer-box";
import { CopyButton, UserMessage } from "@/components/conversation/message";
import { Steps } from "@/components/conversation/steps";
import { Working } from "@/components/conversation/working";
import { getModelById } from "@/lib/catalog";
import type { TurnReport } from "@/lib/code/engine/turn";
import { threadReader, type Turn, type TurnItem } from "@/lib/code/thread";
import { useFromEnd } from "@/lib/hooks/use-from-end";
import { useCodeStore } from "@/lib/store/code-store";
import { cn } from "@/lib/utils";

/** Turns this far from the end are skipped by the browser until they are scrolled to. */
const ALWAYS_DRAWN = 4;

export function CodeThread({ onSend }: { onSend: (text: string) => void }) {
  const trace = useCodeStore((s) => s.trace);
  const running = useCodeStore((s) => s.running);
  const reader = React.useRef(threadReader());
  const turns = React.useMemo(() => reader.current(trace), [trace]);
  const from = useFromEnd(turns.length, turns[0]?.id);
  const send = React.useRef(onSend);
  send.current = onSend;
  const say = React.useCallback((t: string) => send.current(t), []);

  return (
    <div className="space-y-7">
      {turns.slice(from).map((turn, k) => {
        const i = from + k;
        const last = i === turns.length - 1;
        return (
          <div
            key={turn.id}
            className={cn(turns.length - i > ALWAYS_DRAWN && "[contain-intrinsic-size:auto_400px] [content-visibility:auto]")}
          >
            <TurnView turn={turn} live={last && running} last={last} say={say} />
          </div>
        );
      })}
      {running && <Status turn={turns[turns.length - 1]} />}
    </div>
  );
}

const TurnView = React.memo(function TurnView({
  turn,
  live,
  last,
  say,
}: {
  turn: Turn;
  live: boolean;
  last: boolean;
  say: (text: string) => void;
}) {
  const text = turn.items.reduce((s, i) => (i.kind === "text" ? `${s}${s && "\n\n"}${i.text}` : s), "");
  return (
    <div className="space-y-4">
      {turn.said !== null && (
        <UserMessage text={turn.said} attachments={turn.about && <About names={turn.about} />}>
          <Rewind turnId={turn.id} />
        </UserMessage>
      )}
      {turn.items.length > 0 && (
        <div className="group/reply">
          {turn.items.map((item, i) => (
            <Item key={item.id} item={item} live={live && i === turn.items.length - 1} end={last && !live && i === turn.items.length - 1} say={say} />
          ))}
          {!live && text && (
            <div className={cn("-ml-2 mt-1 h-8 transition-opacity focus-within:opacity-100", !last && "sm:opacity-0 sm:group-hover/reply:opacity-100")}>
              <CopyButton text={text} label="Copy reply" />
            </div>
          )}
        </div>
      )}
    </div>
  );
});

function Item({
  item,
  live,
  end,
  say,
}: {
  item: TurnItem;
  /** Still being made. */
  live: boolean;
  /** The last thing in the conversation, with nothing running. */
  end: boolean;
  say: (text: string) => void;
}) {
  switch (item.kind) {
    case "text":
      return (
        <div className="prose-atlas my-2 text-body">
          <Markdown streaming={live}>{item.text}</Markdown>
        </div>
      );
    case "steps":
      return <Steps steps={item.steps} live={live} />;
    case "said":
      return (
        <div className="my-3">
          <UserMessage text={item.text} attachments={item.about && <About names={item.about} />} note="Sent while working" />
        </div>
      );
    case "plan":
      return item.status === "pending" ? null : (
        <Fold
          icon={ListChecks}
          label={item.status === "approved" ? "Plan approved" : "Plan sent back"}
          note={item.feedback}
        >
          <Markdown>{item.plan}</Markdown>
        </Fold>
      );
    case "question":
      return item.answer == null ? null : (
        <p className="my-2 flex items-start gap-2 text-sm text-muted-foreground">
          <MessageCircleQuestion className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            {item.question} <span className="font-medium text-foreground">{item.answer || "Skipped"}</span>
          </span>
        </p>
      );
    case "compacted":
      return (
        <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          Earlier messages summarised to make room
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    case "review":
      return (
        <div className="my-3 rounded-xl border border-border p-3.5">
          <p className="mb-1.5 flex items-center gap-2 text-sm font-medium">
            <ScanSearch className="size-4 text-amber" aria-hidden /> The review found something
            <span className="ml-auto truncate text-xs font-normal text-muted-foreground">{getModelById(item.modelId)?.name ?? item.modelId}</span>
          </p>
          <div className="prose-atlas text-sm">
            <Markdown>{item.text}</Markdown>
          </div>
          <Button size="sm" className="mt-2.5" onClick={() => say(`Fix what the review found:\n\n${item.text}`)}>
            Fix these
          </Button>
        </div>
      );
    case "error":
      return (
        <div role={end ? "alert" : undefined} className="my-2 flex items-start gap-2.5 text-sm text-danger">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.text}</p>
          {end && (
            <Button size="sm" className="shrink-0" onClick={() => say("Continue")}>
              Carry on
            </Button>
          )}
        </div>
      );
    case "report":
      return <Report report={item.report} />;
  }
}

function Fold({
  icon: Icon,
  label,
  note,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  note?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="my-2 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-7 max-w-full items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon className="size-4 shrink-0" />
        <span className="shrink-0">{label}</span>
        {note && <span className="min-w-0 truncate">{note}</span>}
      </button>
      <Collapsible open={open}>
        <div className="prose-atlas mt-1 rounded-xl bg-surface-2/60 px-3.5 py-2.5">{children}</div>
      </Collapsible>
    </div>
  );
}

const CHECKED: Record<TurnReport["verification"], { label: string; icon: typeof CircleCheck; tone?: string }> = {
  passed: { label: "Checks passed", icon: CircleCheck, tone: "text-success" },
  failed: { label: "Checks failed", icon: CircleAlert, tone: "text-danger" },
  unverified: { label: "No checks in this project", icon: CircleDashed },
  skipped: { label: "Not checked", icon: CircleDashed },
};

/** The last line of a turn that changed something: how much, and whether it holds up. */
function Report({ report }: { report: TurnReport }) {
  const { openChanges } = useThreadActions();
  const n = report.files.length;
  const c = CHECKED[report.verification];
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {n > 0 && (
        <button
          type="button"
          disabled={!openChanges}
          onClick={() => openChanges?.()}
          className="inline-flex min-h-7 items-center gap-1.5 transition-colors enabled:hover:text-foreground"
        >
          <FileDiff className="size-4" aria-hidden />
          {n} file{n === 1 ? "" : "s"} changed
        </button>
      )}
      <span
        className="inline-flex items-center gap-1.5"
        title={
          report.verification === "unverified"
            ? "The project has no test, lint, type check or build script"
            : report.verdicts.map((v) => v.command).join(", ") || undefined
        }
      >
        <c.icon className={cn("size-4", c.tone)} aria-hidden />
        {c.label}
      </span>
    </div>
  );
}

/** What was pointed at with a message. */
function About({ names = [] }: { names?: string[] }) {
  return names.map((n, i) => (
    <Chip key={i} icon={<MousePointerClick />}>
      {n}
    </Chip>
  ));
}

/** Put things back as they were before this message. */
function Rewind({ turnId }: { turnId: string }) {
  const id = useCodeStore((s) => s.checkpoints.find((c) => c.turnId === turnId)?.id);
  const running = useCodeStore((s) => s.running);
  if (!id) return null;
  const go = (what: "code" | "conversation" | "both") => void useCodeStore.getState().rewind(id, what);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="Go back to before this" disabled={running}>
          <History />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onSelect={() => go("both")}>Undo files and conversation</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go("code")}>Undo the files only</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go("conversation")}>Undo the conversation only</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Alive, for how long, and why it is waiting when it is. */
function Status({ turn }: { turn: Turn | undefined }) {
  const startedAt = useCodeStore((s) => s.startedAt);
  const waiting = useCodeStore((s) => s.waiting);
  const tokens = useCodeStore((s) => s.runTokens);
  const cost = useCodeStore((s) => s.runCostUsd);
  const asked = useCodeStore((s) => !!(s.pendingApproval || s.pendingPlan || s.pendingQuestion));
  const last = turn?.items[turn.items.length - 1];
  // A step at work already says what is happening.
  const said = last?.kind === "steps" || last?.kind === "text";
  return (
    <Working
      startedAt={startedAt}
      waiting={asked ? { text: "Waiting for you" } : waiting}
      label={said ? undefined : "Thinking"}
      extra={[tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k tokens` : null, cost >= 0.005 ? `$${cost.toFixed(2)}` : null].filter(Boolean).join(", ") || undefined}
    />
  );
}
