/**
 * What happens once a turn has ended: the conversation is named, the artifacts
 * in the reply are recorded, a build's workspace is mirrored both ways, and the
 * thread is indexed for search.
 *
 * Every step is additive. A turn that has already been shown and saved must
 * never fail because one of these did, so each one swallows its own errors.
 *
 * Everything is filed under the conversation the turn began in, passed in
 * explicitly, so a turn that finished while the user was reading another
 * conversation still records its artifacts where they belong.
 */
import { artifactsToRecord } from "@/lib/chat/artifact-extract";
import { recordVersion } from "@/lib/chat/artifact-repo";
import { indexConversation } from "@/lib/chat/chat-index";
import { lexicalEmbedder } from "@/lib/chat/embed";
import type { ChatMessage } from "@/lib/chat/types";
import { bindWorkspace, toWorkspacePath, type BuildStores } from "@/lib/chat/workspace/fs";
import { mirrorInputs } from "@/lib/chat/workspace/mirror";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { generateTitle } from "./title";
import type { ChatPost } from "./tool-runner";

export interface AfterTurnInput {
  convId: string;
  asstId: string;
  modelId: string;
  finalText: string;
  /** The reply ended in an error. */
  errored: boolean;
  buildMode: boolean;
  buildStores: BuildStores | null;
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
  onArtifactChanged: () => void;
  onWorkspaceChanged: () => void;
}

export async function afterTurn(i: AfterTurnInput, ports: AfterTurnPorts): Promise<void> {
  const { convId, asstId, finalText } = i;
  if (!convId) return;

  if (i.title && finalText.trim() && !i.errored) {
    const { user, titleAtStart } = i.title;
    void generateTitle(ports.post, i.modelId, user, finalText).then((title) => {
      // Only if nobody renamed it while the title was being written.
      if (title && ports.currentTitle(convId) === titleAtStart) ports.rename(convId, title);
    });
  }

  // Every artifact in the reply, not just the best one: a reply containing
  // `index.html` and `styles.css` must record both, because the second is what
  // the first links to. A fence that never closed is recorded too, flagged
  // `truncated`; the rule lives in `artifactsToRecord`.
  const arts = artifactsToRecord(finalText);
  if (arts.length) {
    try {
      for (const art of arts) {
        await recordVersion({
          conversationId: convId,
          // Only the primary artifact claims the message: two versions of
          // different files sharing a messageId would each overwrite the other
          // on a regenerate.
          messageId: art.path ? undefined : asstId,
          path: art.path,
          kind: art.type,
          lang: art.lang,
          title: art.title,
          code: art.code,
          ...(art.truncated ? { truncated: true } : {}),
        });
      }
      ports.onArtifactChanged();
    } catch {
      /* artifact history is additive; never fail the turn over it */
    }
  }

  // A build's files go both ways. A fence the model named with `path=` lands in
  // the workspace, because models often write the fence instead of calling the
  // tool; and every workspace file is mirrored into artifacts, because the
  // preview, history and revert are all fed by `recordVersion`, which no
  // filesystem write calls.
  if (i.buildMode) {
    try {
      const named = arts.filter((a) => a.path && a.code.trim());
      if (named.length) {
        const stores = i.buildStores ?? (await bindWorkspace(convId));
        for (const a of named) {
          const abs = toWorkspacePath(a.path!);
          if (abs) await stores.files.write(abs, a.code);
        }
      }
      const snap = await workspaceSnapshot(convId);
      for (const m of mirrorInputs(snap.files)) {
        await recordVersion({ conversationId: convId, ...m });
      }
      if (snap.files.length) {
        ports.onArtifactChanged();
        ports.onWorkspaceChanged();
      }
    } catch {
      /* the workspace mirror is additive; never fail the turn over it */
    }
  }

  // Past-chat search. After the turn, so a half-streamed reply never lands in
  // the index; idempotent by fingerprint; a no-op in incognito.
  if (i.index) {
    void indexConversation(i.index.conversation, i.index.thread, lexicalEmbedder).catch(() => {
      /* search is a nicety; never surface an indexing failure */
    });
  }
}
