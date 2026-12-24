"use client";

import * as React from "react";
import { moveQueue } from "@/lib/chat/queue";
import { NO_CONVERSATION } from "@/lib/chat/session/run-store";
import { useChatStore } from "@/lib/store/chat-store";
import type { PaneId } from "@/lib/workbench/layout";
import { keyFor, newKey, useWorkbench } from "@/lib/workbench/store";

/** Chats whose work has come up beside them by itself. Once each: closing it is an answer. */
const cameUp = new Set<string>();
/** A pane beside the conversation needs this much window. Under it, one would cover what is being read. */
const ROOM_FOR_TWO = 900;

/** The panes of the chat on screen, and when one opens without being asked for. */
export function useChatPanes(activeId: string | null) {
  const layoutKey = keyFor("chat", activeId);

  // The first message gives a chat its id. What was open or waiting while it had none goes with it.
  const before = React.useRef(activeId);
  React.useLayoutEffect(() => {
    const from = before.current;
    before.current = activeId;
    if (from !== null || !activeId) return;
    const made = useChatStore.getState().conversations.find((c) => c.id === activeId)?.createdAt ?? 0;
    // An older one was opened from the list, and has its own.
    if (Date.now() - made > 3_000) return;
    useWorkbench.getState().adopt(newKey("chat"), keyFor("chat", activeId));
    moveQueue(NO_CONVERSATION, activeId);
  }, [activeId]);

  /** Read when it is called: it is also called from work that began before this render. */
  const show = React.useCallback((pane: PaneId) => useWorkbench.getState().openPane(keyFor("chat", useChatStore.getState().activeId), pane), []);

  const showWork = React.useCallback(() => {
    const id = useChatStore.getState().activeId;
    if (!id || cameUp.has(id) || window.innerWidth < ROOM_FOR_TWO) return;
    cameUp.add(id);
    show("preview");
  }, [show]);

  return { layoutKey, show, showWork };
}
