import { artifactStore, listArtifactsForConversation, listVersions, pathOf, type ArtifactRecord, type ArtifactStorageRow, type ArtifactVersionRecord } from "../artifact-repo";
import { allBlobs, writeBlob } from "../files/blob-repo";
import { ARTIFACT_STORAGE, ARTIFACT_VERSIONS, ARTIFACTS, BY_ARTIFACT } from "../idb";
import { uuid } from "../types";
import { toWorkspacePath } from "./fs";
import { workspaceRepo } from "./repo";

/** The versions that the copied messages saw: theirs, and what was mended or changed by hand right after them. */
function seenBy(versions: ArtifactVersionRecord[], messages: ReadonlyMap<string, string>): ArtifactVersionRecord[] {
  let on = true;
  return versions.filter((v) => {
    if (v.messageId) on = messages.has(v.messageId);
    return on;
  });
}

/**
 * The files of one chat, copied into another that is being made from it:
 * their history, what a page has saved, the checklist and the downloads.
 *
 * From storage and not from the messages, which do not say what a tool wrote,
 * moved or removed. Everything gets an id of its own, or the two would write
 * over each other's saved data for as long as both exist.
 *
 * `messages` are the ones that come along, with their new ids. Then every file
 * comes as those left it, and each version still knows its reply. Without them
 * it all comes as it is now.
 *
 * Do this before the new chat is on screen: opened, it looks for its files.
 */
export async function copyFiles(from: string, to: string, messages?: ReadonlyMap<string, string>): Promise<void> {
  if (from === to) return;
  const repo = await workspaceRepo();
  const { files, tasks } = await repo.snapshot(from);
  const now = new Map(files.map((f) => [f.path, f.content]));

  const store = await artifactStore();
  for (const source of store ? await listArtifactsForConversation(from) : []) {
    const path = pathOf(source);
    const at = toWorkspacePath(path);
    const all = await listVersions(source.id);
    const versions = messages ? seenBy(all, messages) : all;
    const last = versions[versions.length - 1];
    if (at && last && versions.length < all.length) now.set(at, last.code);
    if (!last) {
      if (at) now.delete(at);
      continue;
    }
    const id = uuid();
    await store!.put(ARTIFACTS, { ...source, id, conversationId: to, path, kind: last.kind, title: last.title, currentVersion: versions.length, updatedAt: Date.now() } satisfies ArtifactRecord);
    for (const [i, { messageId, ...v }] of versions.entries()) {
      const then = messageId && messages?.get(messageId);
      await store!.put(ARTIFACT_VERSIONS, { ...v, id: uuid(), artifactId: id, versionNumber: i + 1, ...(then ? { messageId: then } : {}) } satisfies ArtifactVersionRecord);
    }
    // A dashboard without its data or a game without its progress is not a copy.
    for (const row of await store!.allByIndex<ArtifactStorageRow>(ARTIFACT_STORAGE, BY_ARTIFACT, source.id)) await store!.put(ARTIFACT_STORAGE, { ...row, artifactId: id } satisfies ArtifactStorageRow);
  }

  for (const [path, content] of now) await repo.writeFile(to, path, content);
  if (tasks.length) await repo.replaceTasks(to, tasks.map((t) => ({ ...t, id: uuid(), conversationId: to })));
  for (const { path, bytes, messageId } of await allBlobs(from)) {
    if (!messages || !messageId || messages.has(messageId)) await writeBlob(to, path, bytes, messageId && messages?.get(messageId));
  }
}
