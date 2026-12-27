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
  path.flatMap((m) => (m.attachments ?? []).filter((a) => !a.failed && !a.pointed).map((file) => ({ file, at: m.createdAt })));

/** One file, not read yet. While `at` is the same it is the same file. */
export interface ChatFile {
  path: string;
  at: number;
  /** Where it is kept: with a message, as text that can be changed, or as made by a tool. */
  kept: "message" | "text" | "made";
  read: () => Promise<ExecFile | null>;
}

/** `left` are the messages of lines that were left: what was made in them is not here. */
export async function listFilesOfChat(conversationId: string, attached: readonly Attached[], left?: ReadonlySet<string>): Promise<ChatFile[]> {
  const [made, { files: texts }] = await Promise.all([allBlobs(conversationId), workspaceSnapshot(conversationId)]);
  const newest = new Map<string, ChatFile>();
  const offer = (path: string, at: number, kept: ChatFile["kept"], read: ChatFile["read"]) => {
    if ((newest.get(path)?.at ?? -1) <= at) newest.set(path, { path, at, kept, read });
  };
  for (const { file, at } of attached) {
    offer(file.name, at, "message", async () => {
      const blob = await attachedFile(file);
      return blob ? { path: file.name, blob } : null;
    });
  }
  for (const f of made) if (!f.messageId || !left?.has(f.messageId)) offer(f.path, f.createdAt, "made", async () => ({ path: f.path, blob: new Blob([f.bytes]) }));
  for (const f of texts) offer(toRelativePath(f.path), f.updatedAt, "text", async () => ({ path: toRelativePath(f.path), text: f.content }));
  return [...newest.values()];
}

/** The same with what is in them. */
export async function filesOfChat(conversationId: string, attached: readonly Attached[], left?: ReadonlySet<string>): Promise<ExecFile[]> {
  const files = await Promise.all((await listFilesOfChat(conversationId, attached, left)).map((f) => f.read()));
  return files.filter((f) => f !== null);
}
