"use client";

/** The conversation of a chat: what was asked and what came back, oldest first. */

import * as React from "react";
import { AttachmentChip } from "@/components/chat/attachments";
import { Reply, useReplyActions } from "@/components/chat/reply";
import { UserMessage } from "@/components/conversation/message";
import { Steps } from "@/components/conversation/steps";
import { NothingWritten } from "@/components/chat/unfinished";
import { useToTop } from "@/components/conversation/thread";
import { useNow, Working } from "@/components/conversation/working";
import { exchangesOf } from "@/lib/chat/reply-view";
import { useAsksStore } from "@/lib/chat/session/asks";
import { useChatRunStore, type ResearchView } from "@/lib/chat/session/run-store";
import { childrenMap, ROOT } from "@/lib/chat/tree";
import type { ChatMessage, StudyLog } from "@/lib/chat/types";
import type { Step } from "@/lib/conversation/steps";
import { useFromEnd } from "@/lib/hooks/use-from-end";
import { useChatStore } from "@/lib/store/chat-store";
import { cn } from "@/lib/utils";

/** Exchanges this far from the end are skipped by the browser until they are scrolled to. */
const ALWAYS_DRAWN = 4;

/** What the app is doing around the answer, when that is not the answer itself. */
export interface Around {
  /** Looking things up before the model is asked. */
  searching: boolean;
  research: ResearchView | null;
  /** Trying out what was built, or fixing it. */
  checking: "trying" | "fixing" | null;
}

/** It listens to the conversation by itself: typing in the message box redraws none of it. */
export const ChatThread = React.memo(function ChatThread({ runKey, around }: { runKey: string; around: Around }) {
  const messages = useChatStore((s) => s.messages);
  const nodes = useChatStore((s) => s.tree.nodes);
  const conversationId = useChatStore((s) => s.activeId);
  const writing = useChatRunStore((s) => s.running[runKey]);
  const output = useChatRunStore((s) => s.progress[runKey]);
  const siblings = React.useMemo(() => childrenMap(nodes), [nodes]);
  const exchanges = React.useMemo(() => exchangesOf(messages), [messages]);
  const from = useFromEnd(exchanges.length, conversationId);
  /** Before here the model reads a summary instead. */
  const lastFolded = exchanges.findLastIndex((e) => (e.reply ?? e.user)?.folded);
  const looked = React.useMemo(() => (around.research?.steps.length ? researchSteps(around.research) : null), [around.research]);
  // An empty one is a run that has no reply to write to yet.
  const busy = writing !== undefined || around.searching || !!around.checking;

  const place = (m: ChatMessage | undefined) => {
    const ids = m ? siblings.get(m.parentId ?? ROOT) : undefined;
    return { index: Math.max(0, ids?.indexOf(m!.id) ?? 0), count: ids?.length ?? 1 };
  };

  return (
    <div>
      {exchanges.slice(from).map((e, k) => {
        const i = from + k;
        const last = i === exchanges.length - 1;
        // Between the reply's place in the chat and its first request the run does
        // not name it yet. Without this it said for a moment that it had stopped.
        const starting = writing === "" && last && !e.reply?.content && !e.reply?.parts?.length;
        const live = !!e.reply && (e.reply.id === writing || starting);
        const u = place(e.user);
        const r = place(e.reply);
        return (
          <React.Fragment key={e.id}>
            <Pair
              user={e.user}
              reply={e.reply}
              conversationId={conversationId}
              live={live}
              last={last}
              more={from > 0}
              far={exchanges.length - i > ALWAYS_DRAWN}
              userIndex={u.index}
              userCount={u.count}
              replyIndex={r.index}
              replyCount={r.count}
              output={live ? output : undefined}
              looked={last ? looked : null}
              looking={last && around.searching}
            >
              {last && busy && <Status runKey={runKey} around={around} reply={live ? e.reply : undefined} />}
            </Pair>
            {i === lastFolded && !last && (
              <p className="my-6 flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
                Atlas reads a summary of everything above
              </p>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
});


const Pair = React.memo(function Pair({
  user,
  reply,
  conversationId,
  live,
  last,
  more,
  far,
  userIndex,
  userCount,
  replyIndex,
  replyCount,
  output,
  looked,
  looking,
  children,
}: {
  user?: ChatMessage;
  reply?: ChatMessage;
  conversationId: string | null;
  live: boolean;
  last: boolean;
  /** Older ones are still to come above it. */
  more: boolean;
  far: boolean;
  userIndex: number;
  userCount: number;
  replyIndex: number;
  replyCount: number;
  output?: Record<string, string>;
  /** What research did so far, while it does it. After that its message has it. */
  looked: Step[] | null;
  looking: boolean;
  /** What is happening now, under it. */
  children?: React.ReactNode;
}) {
  const act = useReplyActions();
  const box = React.useRef<HTMLDivElement>(null);
  const toTop = useToTop();

  /** The last message this put at the top. */
  const placed = React.useRef<string>();
  React.useEffect(() => {
    const newest = reply ?? user;
    const before = placed.current;
    placed.current = newest?.id;
    // A conversation that is being opened is shown at its end: what is yet to come above would push this away.
    if (!before && more) return;
    // The answer to a message that is already up there does not move it again.
    if (!last || !newest || (before && before === user?.id)) return;
    const just = before ? newest : (user ?? newest);
    if (Date.now() - just.createdAt >= 3_000 || !box.current) return;
    // A second opinion is read beside the answer it is about, while there is room for both.
    if (!user && reply?.secondOpinionOf && box.current.getBoundingClientRect().top < window.innerHeight * 0.6) return;
    toTop?.(box.current);
    // Only what is new counts, not every word of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, reply?.id]);

  const files = user?.attachments?.filter((a) => !a.generated) ?? [];
  const kept = React.useMemo(() => (user?.research ? researchSteps(user.research) : NO_STEPS), [user?.research]);
  const steps = looked ?? kept;
  return (
    <div
      ref={box}
      style={last ? { minHeight: "var(--room, 0px)" } : undefined}
      className={cn("space-y-4 pb-7", far && "[contain-intrinsic-size:auto_400px] [content-visibility:auto]")}
    >
      {user && (
        <UserMessage
          text={user.content}
          attachments={files.length > 0 && files.map((a) => <AttachmentChip key={a.id} att={a} />)}
          onEdit={(t) => act.edit(user.id, t)}
          canEdit={act.canAct}
          versions={{ index: userIndex, count: userCount, onStep: (d) => act.version(user.id, d) }}
        />
      )}
      <div>
        {steps.length > 0 && <Steps steps={steps} live={looking} />}
        {reply && <Reply message={reply} conversationId={conversationId} live={live} newest={last} index={replyIndex} count={replyCount} output={output} />}
        {children}
        {last && user && !reply && !children && steps.length === 0 && <NothingWritten onRetry={() => act.regenerate(user.id)} disabled={!act.canAct} />}
      </div>
    </div>
  );
});

const NO_STEPS: Step[] = [];

/** What research did, as the steps they were. */
function researchSteps(r: StudyLog): Step[] {
  return r.steps.map((s, i): Step => {
    const id = `research:${i}`;
    if (s.kind === "check") {
      const left = s.gaps?.length ?? 0;
      return { kind: "note", id, tone: "info", text: s.state === "doing" ? "Checking what is still missing" : left ? `${left === 1 ? "One question is" : `${left} questions are`} not answered yet, so it looks further` : "Every question has its answer", ...(left && { detail: s.gaps!.join("\n") }) };
    }
    return {
      kind: "tool",
      id,
      name: s.kind === "search" ? "web_search" : "web_fetch",
      args: JSON.stringify(s.kind === "search" ? { query: s.what } : { url: s.what }),
      status: s.state === "doing" ? "running" : s.state === "failed" ? "error" : "done",
      result: s.kind === "search" ? (s.found?.map((f, n) => `[${n + 1}] ${f.title}\n${f.url}`).join("\n\n") || s.why || "Nothing was found.") : (s.why ?? s.title),
    };
  });
}

/** With nothing new for this long, the last thing on screen no longer says what is happening. */
const SILENT_AFTER_MS = 6_000;

/**
 * Whether a reply has had nothing new for a while. Some providers send a tool
 * call in one piece when it is finished, and a call that writes a page takes
 * half a minute.
 */
function useSilent(reply: ChatMessage | undefined): boolean {
  const now = useNow(!!reply);
  const heard = React.useRef({ reply, at: Date.now() });
  if (heard.current.reply !== reply) heard.current = { reply, at: Date.now() };
  return !!reply && now - heard.current.at > SILENT_AFTER_MS;
}

/** Alive, for how long, and what it waits for when it waits. */
function Status({ runKey, around, reply }: { runKey: string; around: Around; reply?: ChatMessage }) {
  const startedAt = useChatRunStore((s) => s.clocks[runKey]?.startedAt ?? null);
  const waiting = useChatRunStore((s) => s.meters[runKey]?.waiting);
  const spent = useChatRunStore((s) => s.meters[runKey]?.spentUsd ?? 0);
  const asked = useAsksStore((s) => !!s.waiting[runKey]?.length);
  // A step at work, or words arriving, already say what is happening.
  const last = reply?.parts?.[reply.parts.length - 1];
  const said = !!reply?.content || (!!last && last.type !== "image");
  const silent = useSilent(reply) && !(last?.type === "tool" && last.status === "running");
  const label = around.searching ? (around.research ? (around.research.questions.length ? "Reading what the web has" : "Thinking about what to find out") : "Searching the web") : around.checking === "trying" ? "Trying it out" : around.checking === "fixing" ? "Fixing what went wrong" : reply?.council?.length && !said ? "Hearing several models" : silent && said ? "Writing" : said ? undefined : "Thinking";
  return (
    <Working
      startedAt={reply ? startedAt : null}
      waiting={asked ? { text: "Waiting for you" } : reply ? waiting : null}
      label={label}
      extra={spent >= 0.005 ? `$${spent.toFixed(2)}` : undefined}
    />
  );
}
