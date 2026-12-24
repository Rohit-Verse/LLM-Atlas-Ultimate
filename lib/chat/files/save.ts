/** Getting a file of a conversation onto the person's own disk. Browser only. */
import { attachedFile } from "../attachment-files";
import type { Attachment } from "../types";
import { readBlob } from "./blob-repo";

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const fileName = (path: string): string => path.split("/").pop() || path;

export function saveFile(data: string | Uint8Array | Blob, name: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Not at once: some browsers cancel a download whose address is already gone.
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** A file the person attached. False when it is not on this device. */
export async function saveAttached(a: Attachment): Promise<boolean> {
  const file = await attachedFile(a);
  if (file) saveFile(file, a.name, a.mime);
  return !!file;
}

/** A file a tool made. False when it is no longer stored. */
export async function saveProduced(conversationId: string, path: string): Promise<boolean> {
  const row = await readBlob(conversationId, path).catch(() => null);
  if (!row) return false;
  saveFile(new Uint8Array(row.bytes), fileName(path), row.mime);
  return true;
}
