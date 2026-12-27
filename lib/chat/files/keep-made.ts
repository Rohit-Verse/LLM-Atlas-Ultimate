import type { ExecFile } from "../exec/runtime";
import type { FsStore } from "../fs-commands";
import { toWorkspacePath } from "../workspace/fs";
import { WS_MAX_FILE_BYTES } from "../workspace/types";
import type { removeBlob, writeBlob } from "./blob-repo";

export interface KeepPorts {
  files: FsStore;
  writeBlob: typeof writeBlob;
  removeBlob: typeof removeBlob;
}

/**
 * Keep a file that a script or a command wrote, where its kind belongs.
 *
 * `size` is null when it joined the texts of the chat, and with them the
 * preview and the versions. `texts` says whether those are others now.
 */
export async function keepMade(chat: string, file: ExecFile, { files, writeBlob, removeBlob }: KeepPorts, messageId?: string): Promise<{ size: number | null; texts: boolean }> {
  const abs = toWorkspacePath(file.path);
  if (file.text !== undefined && abs && file.text.length <= WS_MAX_FILE_BYTES) {
    await files.write(abs, file.text);
    await removeBlob(chat, file.path);
    return { size: null, texts: true };
  }
  // Everything else is a file to take away: what is not text, and tables too
  // long to be read. One path is one file, so the shorter one before it goes.
  const bytes = file.bytes ?? new TextEncoder().encode(file.text ?? "");
  const written = await writeBlob(chat, file.path, bytes.slice().buffer as ArrayBuffer, messageId);
  if (!written.ok) throw new Error(written.reason ?? "there is no room for it");
  const instead = !!abs && file.text !== undefined && !!(await files.read(abs));
  if (instead) await files.remove(abs);
  return { size: bytes.byteLength, texts: instead };
}
