"use client";

import * as React from "react";
import { getModelById, modelAccess } from "@/lib/catalog";
import type { Attachment } from "@/lib/chat/types";
import { isRunning, NO_CONVERSATION, NOTHING_AROUND, useChatRunStore } from "@/lib/chat/session/run-store";
import * as turns from "@/lib/chat/session/turns";
import { useChatStore } from "@/lib/store/chat-store";

const onScreen = () => useChatStore.getState().activeId;
const key = () => onScreen() ?? NO_CONVERSATION;

/** The turns of the chat on screen. What they do, and where they go on when it is left, is in `lib/chat/session/turns.ts`. */
export function useChatTurns(ctx: turns.TurnContext) {
  const activeId = useChatStore((s) => s.activeId);
  const runKey = activeId ?? NO_CONVERSATION;
  // After every render, and before anything can be sent.
  React.useEffect(() => turns.setTurnContext(runKey, ctx));
  React.useEffect(() => turns.watchChat(runKey), [runKey]);

  const streaming = useChatRunStore((s) => runKey in s.running);
  const { searching = false, research = null, settling = false, repair = null, systemChars = 0 } = useChatRunStore((s) => s.side[runKey] ?? NOTHING_AROUND);

  return {
    streaming,
    runKey,
    searching,
    research,
    settling,
    repair,
    systemChars,
    dismissRepair: () => useChatRunStore.getState().setSide(key(), { repair: null }),
    /** An answer is being written, as of now: for a callback that fires between two renders. */
    busy: () => isRunning(key()),
    /** That, or what it made is still saved, tried out and mended. */
    occupied: () => turns.isOccupied(key()),
    send: (text: string, atts: Attachment[], opts?: { voice?: boolean }) => turns.send(onScreen(), text, atts, opts),
    regenerate: (id: string, modelId?: string) => turns.regenerate(key(), id, modelId),
    secondOpinion: (id: string, modelId: string) => turns.secondOpinion(key(), id, modelId),
    editUser: (id: string, text: string) => turns.editUser(key(), id, text),
    carryOn: (id: string) => turns.carryOn(key(), id),
    stop: () => turns.stop(key()),
    next: () => turns.nextInLine(key()),
    sendNow: (id: string) => turns.sendNow(key(), id),
  };
}

/** Whether `modelId` would need a key the user has not given. */
export function needsKeyFor(modelId: string, hasKey: boolean, servePaid: boolean): boolean {
  const target = getModelById(modelId);
  return !!target && modelAccess(target) === "byok" && !hasKey && !servePaid;
}
