import { keepMade } from "@/lib/chat/files/keep-made";
import { removeBlob, writeBlob } from "@/lib/chat/files/blob-repo";
import { attachedTo, listFilesOfChat } from "@/lib/chat/files/chat-files";
import { activePath, leftBehind } from "@/lib/chat/tree";
import { bindWorkspace, toWorkspacePath } from "@/lib/chat/workspace/fs";
import { keepFile } from "@/lib/chat/workspace/sync";
import { WS_MAX_FILE_BYTES } from "@/lib/chat/workspace/types";
import { useChatStore } from "@/lib/store/chat-store";
import type { ChatShellPorts } from "./shell";

/** The files of a chat as its terminal uses them. */
export function filesInShell(chat: string): Pick<ChatShellPorts, "list" | "keep" | "remove"> {
  const where = () => {
    const tree = useChatStore.getState().treeOf(chat);
    const path = tree ? activePath(tree) : [];
    return { path, left: leftBehind(tree?.nodes ?? {}, path) };
  };
  return {
    list: () => {
      const { path, left } = where();
      return listFilesOfChat(chat, attachedTo(path), left);
    },
    async keep(file) {
      // By hand, so with a version of its own: it is not the next reply that made this.
      if (file.text !== undefined && toWorkspacePath(file.path) && file.text.length <= WS_MAX_FILE_BYTES) {
        await keepFile(chat, { path: file.path, code: file.text });
        return removeBlob(chat, file.path);
      }
      await keepMade(chat, file, { files: (await bindWorkspace(chat)).files, writeBlob, removeBlob });
    },
    async remove(path) {
      const at = toWorkspacePath(path);
      if (at) await (await bindWorkspace(chat)).files.remove(at);
      await removeBlob(chat, path);
    },
  };
}
