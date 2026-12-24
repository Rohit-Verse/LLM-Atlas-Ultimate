/**
 * What happens once a turn has ended: the conversation is named, what the reply
 * made is kept, and the thread is indexed for search.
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
import { generateTitle } from "./title";
import type { ChatPost } from "./tool-runner";

export interface AfterTurnInput {
  convId: string;
  asstId: string;
  modelId: string;
  finalText: string;
  /** The files that stand in its text; see `filesInText`. Those of the answer alone when left out. */
  files?: readonly ArtifactMatch[];
  /** The files its tool wrote or changed. */
  toolWrote?: readonly string[];
  /** The messages of lines that were left: what they made of a file is no change of this reply. */
  left?: ReadonlySet<string>;
  /** The reply ended in an error. */
  errored: boolean;
  /**
   * Name the conversation from this exchange. Only a fresh conversation's first
   * exchange: an edit or a regenerate leaves a second node behind, and
   * re-titling then would overwrite a name the user may have chosen.
   */
  title: { user: string; titleAtStart?: string } | null;
  /**
   * The thread to index, when it is on screen (the store holds only the active
   * path). A turn that finished in the background is indexed the next time a
   * turn in its conversation ends.
   */
  index: { conversation: { id: string; title: string; updatedAt: number }; thread: ChatMessage[] } | null;
}

export interface AfterTurnPorts {
  /** For the title request, which must outlive a Stop on the next turn. */
  post: ChatPost;
  currentTitle: (convId: string) => string | undefined;
  rename: (convId: string, title: string) => void;
}

/** Returns the files this turn made or changed. */
export async function afterTurn(i: AfterTurnInput, ports: AfterTurnPorts): Promise<string[]> {
  const { convId, asstId, finalText } = i;
  if (!convId) return [];

  if (i.title && finalText.trim() && !i.errored) {
    const { user, titleAtStart } = i.title;
    void generateTitle(ports.post, i.modelId, user, finalText).then((title) => {
      // Only if nobody renamed it while the title was being written.
      if (title && ports.currentTitle(convId) === titleAtStart) ports.rename(convId, title);
    });
  }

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
