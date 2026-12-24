import { isPrivateChat } from "./incognito";
import type { ChatRepo } from "./repo";

/**
 * A ChatRepo that writes nothing of a temporary chat.
 *
 * Wrapping the repo is what makes "nothing of it is kept" *provable* rather
 * than merely intended. Every persistence path in the app goes through the
 * `ChatRepo` interface, so deciding here decides for all of them at once,
 * including any write added later by a phase that never heard of temporary
 * chats. The alternative, a check at each of the call sites in chat-store,
 * would be one forgotten branch away from keeping a conversation the user
 * explicitly asked not to keep.
 *
 * Reads pass through unchanged: a temporary chat hides nothing that is already
 * saved. The chat itself lives in the store's in-memory state, which is why it
 * still works with every write dropped, and why closing the tab erases it.
 */
export function guardedRepo(base: ChatRepo): ChatRepo {
  const kept = (conversationId: string) => !isPrivateChat(conversationId);
  return {
    remote: base.remote,

    listConversations: () => base.listConversations(),
    listMessages: (conversationId, opts) => base.listMessages(conversationId, opts),

    async createConversation(input) {
      if (kept(input.id)) await base.createConversation(input);
    },
    async updateConversation(id, patch) {
      if (kept(id)) await base.updateConversation(id, patch);
    },
    async deleteConversation(id) {
      if (kept(id)) await base.deleteConversation(id);
    },
    async addMessage(conversationId, msg) {
      if (kept(conversationId)) await base.addMessage(conversationId, msg);
    },
    async updateMessage(conversationId, id, patch) {
      if (kept(conversationId)) await base.updateMessage(conversationId, id, patch);
    },
    async updateMessages(conversationId, patches) {
      if (kept(conversationId)) await base.updateMessages(conversationId, patches);
    },
  };
}
