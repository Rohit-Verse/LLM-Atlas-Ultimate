"use client";

/** What a chat waits for from the person, and the list it is working through. Both sit above the message box. */

import * as React from "react";
import { ApprovalCard, Checklist, PlanCard, QuestionCard, type ChecklistItem } from "@/components/conversation/cards";
import { describeChatApproval } from "@/lib/chat/approval-text";
import { answerApproval, answerAsk, useAsksStore, type Ask } from "@/lib/chat/session/asks";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import type { ChatMessage } from "@/lib/chat/types";
import type { ApprovalRule, PendingApproval } from "@/lib/mcp/approval";
import { useChatStore } from "@/lib/store/chat-store";

/** One is on screen at a time: the one that has waited longest. */
export const useOpenAsk = (chat: string): Ask | undefined => useAsksStore((s) => s.waiting[chat]?.[0]);

/** What is typed while a card is open is the answer to it. */
export function answerInWords(chat: string, open: Ask, said: string): void {
  if (open.kind === "question") answerAsk(chat, open, said);
  else if (open.kind === "plan") answerAsk(chat, open, { approved: false, feedback: said });
  else answerApproval(chat, open, { instead: said });
}

const START = [{ label: "Start", value: "start" }];

export function AskCard({ chat, remember }: { chat: string; remember: (pending: PendingApproval, rule: ApprovalRule) => void }) {
  const open = useOpenAsk(chat);
  const more = useAsksStore((s) => (s.waiting[chat]?.length ?? 1) - 1);
  if (!open) return null;
  if (open.kind === "question") {
    return <QuestionCard key={open.id} question={open.question} options={open.options} onAnswer={(a) => answerAsk(chat, open, a)} onSkip={() => answerAsk(chat, open, "")} />;
  }
  if (open.kind === "plan") {
    return (
      <PlanCard
        key={open.id}
        plan={open.plan}
        choices={START}
        onApprove={() => answerAsk(chat, open, { approved: true })}
        onKeepPlanning={() => answerAsk(chat, open, { approved: false })}
      />
    );
  }
  return (
    <ApprovalCard
      key={open.id}
      {...describeChatApproval(open.pending)}
      more={more}
      onAnswer={(allow, always) => {
        if (always) remember(open.pending, "always");
        answerApproval(chat, open, allow, always);
      }}
    />
  );
}

const lastReply = (messages: ChatMessage[]) => messages.findLast((m) => m.role === "assistant");
const NO_TODOS: NonNullable<ChatMessage["todos"]> = [];

/** The list of the reply being written, or of one that stopped before it got through it. */
export function ChatChecklist({ chat }: { chat: string }) {
  const running = useChatRunStore((s) => chat in s.running);
  const todos = useChatStore((s) => lastReply(s.messages)?.todos ?? NO_TODOS);
  const stopped = useChatStore((s) => !!lastReply(s.messages)?.stoppedBy);
  const items = React.useMemo<ChecklistItem[]>(
    () => todos.map((t) => ({ text: t.content, state: t.status === "completed" ? "done" : t.status === "in_progress" ? "doing" : "todo" })),
    [todos],
  );
  return running || stopped ? <Checklist items={items} running={running} /> : null;
}
