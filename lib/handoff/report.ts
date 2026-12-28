"use client";

/** Tells a chat how the coding task it handed over stands. */

import { chatRepo } from "@/lib/chat/repo";
import type { ChatMessage } from "@/lib/chat/types";
import { codeSessions } from "@/lib/code/sessions";
import { useChatStore } from "@/lib/store/chat-store";
import { useCodeStore } from "@/lib/store/code-store";
import { outcomeOf, type Handoff, type Outcome } from "./outcome";

async function patch(chat: string, message: string, to: Partial<ChatMessage>): Promise<void> {
  const store = useChatStore.getState();
  if (store.treeOf(chat)?.nodes[message]) {
    store.patchMessage(message, to, chat);
    return store.persistMessage(message, chat);
  }
  // Not at hand: it is read again when it is opened.
  await (await chatRepo()).updateMessage(chat, message, to);
}

/** What the chat's model is told of it too, on every later question. */
const ENDED: Record<Outcome["state"], string> = {
  done: "The work in Atlas Code is finished.",
  stopped: "The work in Atlas Code was stopped before it was finished.",
  failed: "The work in Atlas Code could not be finished.",
};

export const tellOutcome = (chat: string, message: string, at: Pick<Handoff, "projectId" | "taskId">, o: Outcome): Promise<void> =>
  patch(chat, message, {
    content: o.text || ENDED[o.state],
    handoff: { projectId: at.projectId, taskId: at.taskId, state: o.state, ...(o.changed.length ? { changed: o.changed } : {}) },
  });

let following = false;

/** Called by Code when it is opened. It goes on when Code is left. */
export function followHandoffs(): void {
  if (following) return;
  following = true;
  useCodeStore.subscribe((s, before) => {
    if (s.running === before.running && s.sessionId === before.sessionId) return;
    const id = s.sessionId;
    const task = id && s.sessions.find((x) => x.id === id);
    const from = (task && task.from) || s.from;
    if (!from || !s.project || !id) return;
    const at = { projectId: s.project.id, taskId: id };
    if (s.running) void patch(from.chat, from.message, { handoff: { ...at, state: "working" } }).catch(() => {});
    else if (before.running && before.sessionId === id) void tellOutcome(from.chat, from.message, at, outcomeOf(s.trace)).catch(() => {});
  });
}

/**
 * For a message that says "working" while nothing is at work: the page was
 * closed in between. What the task had come to is in what was saved of it.
 */
export async function settleHandoff(chat: string, message: ChatMessage): Promise<void> {
  const h = message.handoff;
  if (!h || h.state !== "working") return;
  const code = useCodeStore.getState();
  if (code.running && code.project?.id === h.projectId) return;
  const saved = h.taskId ? await codeSessions.load(h.taskId).catch(() => null) : null;
  await tellOutcome(chat, message.id, h, saved ? outcomeOf(saved.state.trace) : { state: "stopped", text: h.taskId ? "" : "The work in Atlas Code did not begin.", changed: [] });
}
