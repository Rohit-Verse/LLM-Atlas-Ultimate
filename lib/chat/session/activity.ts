/** Tells the menu which chats are at work, and which wait for an answer. */
import type { Ask } from "@/lib/chat/session/asks";
import { useAsksStore } from "@/lib/chat/session/asks";
import { NO_CONVERSATION, useChatRunStore, type RunSide } from "@/lib/chat/session/run-store";
import { useChatStore } from "@/lib/store/chat-store";
import { publishActivity, type Activity } from "@/lib/workbench/activity";

const WAITS: Record<Ask["kind"], string> = {
  question: "Has a question for you",
  plan: "Has a plan for you to read",
  approval: "Waits for your OK",
};

export function chatActivity(
  running: Record<string, string>,
  side: Record<string, RunSide>,
  waiting: Record<string, Ask[]>,
  titleOf: (id: string) => string | undefined,
): Activity[] {
  const ids = new Set([...Object.keys(waiting), ...Object.keys(running), ...Object.keys(side).filter((id) => side[id].settling)]);
  ids.delete(NO_CONVERSATION);
  return [...ids].map((id) => {
    const ask = waiting[id]?.[0];
    const around = side[id];
    const note = ask
      ? WAITS[ask.kind]
      : around?.research && !around.research.done
        ? "Researching"
        : around?.settling
          ? "Trying out what it made"
          : "Answering";
    return { id: `chat:${id}`, title: titleOf(id) ?? "New chat", note, href: `/chat/${encodeURIComponent(id)}`, ...(ask && { waiting: true }) };
  });
}

const publish = () => {
  const { running, side } = useChatRunStore.getState();
  const { conversations } = useChatStore.getState();
  publishActivity("chat", chatActivity(running, side, useAsksStore.getState().waiting, (id) => conversations.find((c) => c.id === id)?.title));
};

/** Called once, by the engine, when it is loaded. */
export function followChats(): void {
  if (typeof window === "undefined") return;
  useAsksStore.subscribe(publish);
  useChatRunStore.subscribe((s, before) => {
    if (s.running !== before.running || s.side !== before.side) publish();
  });
  useChatStore.subscribe((s, before) => {
    if (s.conversations !== before.conversations) publish();
  });
}
