/**
 * Everything an attached file says.
 *
 * A message keeps the beginning of a long file, or its row would carry
 * megabytes that every search and every edit of the chat reads again. The file
 * itself is kept beside it, and is read here once more when an answer needs
 * what comes after the beginning.
 */
import { attachedFile } from "../attachment-files";
import type { Attachment } from "../types";
import { pdfPictures } from "./pdf";

const KEPT = 6;
const read = new Map<string, Promise<string | undefined>>();

/** Its whole text, or nothing when the file is no longer in this browser. */
export function wholeText(a: Attachment): Promise<string | undefined> {
  const known = read.get(a.id);
  if (known) return known;
  const text = (async () => {
    const blob = await attachedFile(a);
    if (!blob) return undefined;
    const { parseAttachment } = await import("../attachments");
    const { text, failed } = await parseAttachment(new File([blob], a.name, { type: a.mime }), Infinity);
    return failed ? undefined : text;
  })().catch(() => undefined);
  read.set(a.id, text);
  if (read.size > KEPT) read.delete(read.keys().next().value!);
  // Not there now does not mean never: it may still be on its way into the storage.
  void text.then((t) => t === undefined && read.get(a.id) === text && read.delete(a.id));
  return text;
}

/** Pages of an attached PDF as pictures. */
export async function pagePictures(a: Attachment, pages: readonly number[]): Promise<{ page: number; dataUrl: string }[]> {
  const blob = await attachedFile(a);
  return blob ? pdfPictures(await blob.arrayBuffer(), pages) : [];
}
