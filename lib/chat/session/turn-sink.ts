/**
 * Where a running turn writes its reply: into its own conversation, on screen
 * or not. The store keeps that one at hand for as long as something goes on in
 * it, so going to another chat does not stop the answer.
 */
import type { useChatStore as Store } from "@/lib/store/chat-store";
import { useChatStore } from "@/lib/store/chat-store";
import type { TurnSink } from "./run-turn";

export function createTurnSink(conversationId: string, asstId: string, store: typeof Store = useChatStore): TurnSink {
  return {
    patch: (partial) => store.getState().patchMessage(asstId, partial, conversationId),
    persist: () => store.getState().persistMessage(asstId, conversationId),
    current: () => store.getState().treeOf(conversationId)?.nodes[asstId],
  };
}
