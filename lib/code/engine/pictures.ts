/** Pictures a message names, for a model that can see. */

import type { LoopMessage } from "@/lib/agent-core/loop";
import type { FileContent } from "../project/files";

const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
/** Each is sent again with every step. */
const MOST = 4;

export const isPicture = (path: string): boolean => PICTURE.test(path);

export interface Seen {
  path: string;
  dataUrl: string;
}

export async function picturesOf(paths: readonly string[], read: (path: string) => Promise<FileContent>): Promise<Seen[]> {
  const { asPicture } = await import("@/lib/chat/attachments");
  const out: Seen[] = [];
  for (const path of paths.filter(isPicture).slice(-MOST)) {
    const bytes = await read(path).catch(() => null);
    if (!bytes || typeof bytes === "string") continue;
    const ext = path.split(".").pop()!.toLowerCase();
    const picture = await asPicture(new File([bytes as BlobPart], path, { type: `image/${ext === "jpg" ? "jpeg" : ext}` })).catch(() => null);
    if (picture) out.push({ path, dataUrl: picture.dataUrl });
  }
  return out;
}

const told = (paths: readonly string[]) => `(Pictures with this message: ${paths.join(", ")})`;

/** The message with what is to be seen, and it says which picture is which. */
export const withPictures = (text: string, seen: readonly Seen[]): LoopMessage["content"] =>
  seen.length ? [{ type: "text", text: `${text}\n\n${told(seen.map((s) => s.path))}` }, ...seen.map((s) => ({ type: "image_url", image_url: { url: s.dataUrl } }))] : text;

/** For a model that cannot see, and for keeping: the words without the pictures. */
export function withoutPictures<T extends Pick<LoopMessage, "content">>(messages: readonly T[], blind = false): T[] {
  return messages.map((m) => {
    if (!Array.isArray(m.content)) return m;
    const text = (m.content as { type: string; text?: string }[]).map((p) => p.text ?? "").filter(Boolean).join("\n\n");
    return { ...m, content: blind ? `${text}\n(You cannot see pictures. Say so if the task depends on them.)` : text };
  });
}
