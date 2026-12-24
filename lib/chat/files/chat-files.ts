/**
 * Every file of a chat, as Python finds it: what the person attached, what
 * tools made, and what replies wrote. Where one name was used more than once,
 * the newest of them.
 */
import { attachedFile } from "../attachment-files";
import type { ExecFile } from "../exec/runtime";
import type { Attachment, ChatMessage } from "../types";
import { toRelativePath } from "../workspace/fs";
import { workspaceSnapshot } from "../workspace/repo";
import { allBlobs } from "./blob-repo";

/** A file, and when it was attached. */
export interface Attached {
  file: Attachment;
  at: number;
}

export const attachedTo = (path: readonly ChatMessage[]): Attached[] =>
  path.flatMap((m) => (m.attachments ?? []).filter((a) => !a.failed).map((file) => ({ file, at: m.createdAt })));

/** `left` are the messages of lines that were left: what was made in them is not here. */
export async function filesOfChat(conversationId: string, attached: readonly Attached[], left?: ReadonlySet<string>): Promise<ExecFile[]> {
  const [made, { files: texts }] = await Promise.all([allBlobs(conversationId), workspaceSnapshot(conversationId)]);
  const newest = new Map<string, { at: number; read: () => Promise<ExecFile | null> }>();
  const offer = (path: string, at: number, read: () => Promise<ExecFile | null>) => {
    if ((newest.get(path)?.at ?? -1) <= at) newest.set(path, { at, read });
  };
  for (const { file, at } of attached) {
    offer(file.name, at, async () => {
      const blob = await attachedFile(file);
      return blob ? { path: file.name, blob } : null;
    });
  }
  for (const f of made) if (!f.messageId || !left?.has(f.messageId)) offer(f.path, f.createdAt, async () => ({ path: f.path, blob: new Blob([f.bytes]) }));
  for (const f of texts) offer(toRelativePath(f.path), f.updatedAt, async () => ({ path: toRelativePath(f.path), text: f.content }));
  const files = await Promise.all([...newest.values()].map((f) => f.read()));
  return files.filter((f) => f !== null);
}
