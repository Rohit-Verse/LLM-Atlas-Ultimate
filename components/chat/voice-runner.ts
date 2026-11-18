import type { VoiceTurnRunner } from "@/lib/hooks/use-voice-session";
import type { ChatMessage } from "@/lib/chat/types";

/**
 * Voice turns as ordinary chat turns.
 *
 * A spoken question is sent exactly as a typed one would be — same model,
 * tools, memory, title and transcript — with the voice instructions on its
 * system prompt. The reply is followed in the chat store as it streams and
 * handed to the voice session to be read aloud. Interrupting the voice session
 * stops the chat turn; the part already written stays in the conversation.
 */
export interface ChatVoiceDeps {
  /** Send a voice turn in the conversation on screen; resolves when it ends. */
  send: (text: string) => Promise<void>;
  stop: () => void;
  /** Called with the newest message on the active path whenever the store changes. */
  subscribe: (listener: (last: ChatMessage | undefined) => void) => () => void;
  lastMessage: () => ChatMessage | undefined;
}

export function makeChatVoiceRunner(deps: ChatVoiceDeps): VoiceTurnRunner {
  return async ({ question, signal }, cb) => {
    const before = deps.lastMessage()?.id;
    let replyId: string | null = null;
    let heard = "";
    const unsubscribe = deps.subscribe((last) => {
      if (!last || last.role !== "assistant" || last.id === before) return;
      if (replyId && last.id !== replyId) return;
      replyId = last.id;
      if (last.error || last.content === heard) return;
      heard = last.content;
      cb.onDelta(last.content);
    });
    const onAbort = () => deps.stop();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      await deps.send(question);
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
    }
    const last = deps.lastMessage();
    if (!signal.aborted && last && last.id === replyId && last.error) {
      cb.onError(last.content || "That did not go through.");
    }
  };
}
