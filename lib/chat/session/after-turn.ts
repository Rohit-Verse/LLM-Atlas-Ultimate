/**
 * What happens once a turn has ended: what the reply made is kept, and the
 * thread is indexed for search.
 *
 * Every step is additive. A turn that has already been shown and saved must
 * never fail because one of these did, so each one swallows its own errors.
 *
 * Everything is filed under the conversation the turn began in, passed in
 * explicitly, so a turn that finished while the user was reading another
 * conversation still keeps its files where they belong.
 */
import { filesIn, type ArtifactMatch } from "@/lib/chat/artifact-extract";
import { indexConversation } from "@/lib/chat/chat-index";
import { lexicalEmbedder } from "@/lib/chat/embed";
import type { ChatMessage } from "@/lib/chat/types";
import { changedBy, keepVersions, keepWritten } from "@/lib/chat/workspace/sync";

export interface AfterTurnInput {
  convId: string;
  asstId: string;
  finalText: string;
  /** The files that stand in its text; see `filesInText`. Those of the answer alone when left out. */
  files?: readonly ArtifactMatch[];
  /** The files its tool wrote or changed. */
  toolWrote?: readonly string[];
  /** The messages of lines that were left: what they made of a file is no change of this reply. */
  left?: ReadonlySet<string>;
  /** The thread to index for the search of past chats. */
  index: { conversation: { id: string; title: string; updatedAt: number }; thread: ChatMessage[] } | null;
}

/** Returns the files this turn made or changed. */
export async function afterTurn(i: AfterTurnInput): Promise<string[]> {
  const { convId, asstId, finalText } = i;
  if (!convId) return [];

  let changed: string[] = [];
  try {
    await keepWritten(convId, asstId, i.files ?? filesIn(finalText), i.toolWrote);
    await keepVersions(convId, asstId, i.left);
    changed = await changedBy(convId, asstId);
  } catch {
    /* the reply itself has them; never fail the turn over keeping them */
  }

  // Past-chat search. After the turn, so a half-streamed reply never lands in
  // the index; idempotent by fingerprint; a no-op in incognito.
  if (i.index) {
    void indexConversation(i.index.conversation, i.index.thread, lexicalEmbedder).catch(() => {
      /* search is a nicety; never surface an indexing failure */
    });
  }
  return changed;
}
