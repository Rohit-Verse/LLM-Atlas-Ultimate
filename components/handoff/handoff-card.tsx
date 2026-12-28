"use client";

import * as React from "react";
import { Check, CircleAlert, CircleStop, Loader2, SquareTerminal } from "lucide-react";
import { useActivity } from "@/components/workbench/use-activity";
import { useGo } from "@/components/workbench/use-go";
import { leaveFor } from "@/lib/code/leaving";
import { projectHref, taskHref } from "@/lib/code/links";
import type { ChatMessage } from "@/lib/chat/types";
import { handOver } from "@/lib/handoff/to-code";
import { useChatStore } from "@/lib/store/chat-store";
import { cn } from "@/lib/utils";

const SAID = { done: "Finished in Code", stopped: "Stopped before it was finished", failed: "Could not be finished" };
const ICON = { done: Check, stopped: CircleStop, failed: CircleAlert };
/** A task that has just been handed over takes a moment to show up as work. */
const PATIENCE_MS = 20_000;

/** In a chat: the work that went on in Code, and how it stands. */
export function HandoffCard({ message, chatId }: { message: ChatMessage; chatId: string | null }) {
  const { go, startNew } = useGo();
  const h = message.handoff!;
  const href = h.taskId ? taskHref(h.projectId, h.taskId) : projectHref(h.projectId);
  const now = useActivity().find((a) => a.id.startsWith(`code:${h.projectId}:`) && (!h.taskId || a.id.endsWith(`:${h.taskId}`)));
  const working = h.state === "working";
  // The page was left before Code had begun, so there is no task to open.
  const asked = useChatStore((s) => s.messages.find((m) => m.id === message.parentId)?.content);
  const unbegun = !working && !h.taskId && !!asked && !!chatId;

  // It says so, and nothing is at work: the page was closed in between.
  React.useEffect(() => {
    if (!working || now || !chatId) return;
    const wait = Math.max(1_500, message.createdAt + PATIENCE_MS - Date.now());
    const t = setTimeout(() => void import("@/lib/handoff/report").then((m) => m.settleHandoff(chatId, message)).catch(() => {}), wait);
    return () => clearTimeout(t);
  }, [working, now, chatId, message]);

  const Icon = h.state === "working" ? Loader2 : ICON[h.state];
  const n = h.changed?.length ?? 0;
  return (
    <button
      type="button"
      onClick={() => (unbegun ? startNew("code", asked, { handOver: handOver(chatId, asked) }) : leaveFor(() => go(href), { projectId: h.projectId, taskId: h.taskId }))}
      className="group/made my-3 flex w-full max-w-md items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-left text-sm transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <SquareTerminal className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 font-medium">
          {h.state === "working" ? "Working on it in Code" : unbegun ? "Not begun in Code" : SAID[h.state]}
          <Icon className={cn("size-3.5 shrink-0", working ? "animate-spin text-action motion-reduce:animate-none" : h.state === "done" ? "text-success" : h.state === "failed" ? "text-danger" : "text-muted-foreground")} aria-hidden />
        </span>
        <span className="block truncate text-muted-foreground">
          {working ? <span className="atlas-live-text">{now?.note ?? "Starting"}</span> : unbegun ? "You left before it could start" : n ? `${n} ${n === 1 ? "file" : "files"} changed: ${h.changed!.join(", ")}` : "No files changed"}
        </span>
      </span>
      <span className="shrink-0 text-muted-foreground transition-colors group-hover/made:text-foreground">{unbegun ? "Start" : "Open"}</span>
    </button>
  );
}
