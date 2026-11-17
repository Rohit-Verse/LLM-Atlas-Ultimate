/**
 * Where a running turn writes its reply.
 *
 * The chat store's `patchMessage` and `persistMessage` only reach the
 * conversation on screen. That was why switching conversations had to stop the
 * run: the rest of the reply had nowhere to go. The sink keeps the run's own
 * copy of the reply, forwards changes to the store while its conversation is on
 * screen, and saves by conversation id when it is not.
 */
import type { ChatMessage } from "@/lib/chat/types";
import { useChatStore } from "@/lib/store/chat-store";
import { clearInflight, setInflight } from "./inflight";
import type { TurnSink } from "./run-turn";

export interface ChatTurnSink extends TurnSink {
  /** The turn is over; stop overlaying the live copy. */
  done: () => void;
}

export function createTurnSink(
  conversationId: string,
  asstId: string,
  store: typeof useChatStore = useChatStore,
): ChatTurnSink {
  let node: ChatMessage | undefined = store.getState().tree.nodes[asstId];
  const onScreen = () => (store.getState().activeId ?? "") === conversationId;

  return {
    patch(partial) {
      if (node) node = { ...node, ...partial };
      if (node && conversationId) setInflight(conversationId, node);
      if (onScreen()) store.getState().patchMessage(asstId, partial);
    },
    async persist() {
      // On screen, the store's copy is the fuller one: it also carries anything
      // the user did to the message meanwhile, such as pinning it.
      if (onScreen()) return store.getState().persistMessage(asstId);
      if (node && conversationId) await store.getState().persistNode(conversationId, node);
    },
    current: () => (onScreen() ? store.getState().tree.nodes[asstId] : undefined) ?? node,
    done() {
      clearInflight(asstId);
    },
  };
}
