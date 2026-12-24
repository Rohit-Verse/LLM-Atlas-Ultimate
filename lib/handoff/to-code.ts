"use client";

/** A chat goes on in Code: with everything it has, and it is told how that ends. */

import { toMarkdown, slugify } from "@/lib/chat/export";
import { attachedTo, filesOfChat } from "@/lib/chat/files/chat-files";
import { activePath, leftBehind } from "@/lib/chat/tree";
import { uuid, type ChatMessage } from "@/lib/chat/types";
import { adoptFiles } from "@/lib/chat/workspace/sync";
import { getModelById } from "@/lib/catalog";
import { codeFor } from "@/lib/projects/actions";
import { useChatStore } from "@/lib/store/chat-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { digestOf } from "./digest";

export interface BroughtFile {
  path: string;
  data: Blob | string;
}

/** What Code begins with. */
export interface Handover {
  projectId: string;
  /** Where to tell how it ends. */
  from: { chat: string; message: string; title: string };
  files: BroughtFile[];
  /** Said to the model with the request, and not shown as something the person wrote. */
  context: string;
}

/** Every file of a chat as it is now: what was attached, what was made and what replies wrote. */
export async function filesToBring(chatId: string, path: readonly ChatMessage[], nodes: Record<string, ChatMessage>): Promise<BroughtFile[]> {
  const left = leftBehind(nodes, path);
  await adoptFiles(chatId, left).catch(() => {});
  const files = await filesOfChat(chatId, attachedTo(path), left);
  return files.flatMap((f): BroughtFile[] =>
    f.text !== undefined
      ? [{ path: f.path, data: f.text }]
      : f.blob
        ? [{ path: f.path, data: f.blob }]
        : f.bytes
          ? [{ path: f.path, data: new Blob([f.bytes as BlobPart]) }]
          : [],
  );
}

/**
 * What it returns runs when Code is about to begin: another task may be at
 * work there, and then the person is asked first and can say no.
 */
export function handOver(chatId: string, request: string): () => Promise<Handover> {
  // Its messages stay at hand, whatever is on screen by then.
  const letGo = useChatStore.getState().keep(chatId);
  return () => gather(chatId, request).finally(letGo);
}

async function gather(chatId: string, request: string): Promise<Handover> {
  const store = useChatStore.getState;
  const chat = store().conversations.find((c) => c.id === chatId);
  const tree = store().treeOf(chatId);
  if (!chat || !tree) throw new Error("This chat is no longer open.");
  const path = activePath(tree);
  const files = await filesToBring(chatId, path, tree.nodes);

  const projects = useProjectsStore.getState();
  let projectId = chat.projectId && projects.projects.some((p) => p.id === chat.projectId) ? chat.projectId : null;
  if (!projectId) {
    projectId = projects.create(chat.title);
    await store().setProject(chatId, projectId);
  }
  await codeFor(projectId);

  const record = `.atlas/chats/${slugify(chat.title)}.md`;
  const digest = digestOf(path);
  const context = [
    `<handed_over_from_chat title="${chat.title.replace(/"/g, "'")}">`,
    "The person began this in Atlas Chat and goes on with it here. What was said there is shortened below" +
      ` and whole in ${record}. The request above is what to do now; use the rest to understand it.`,
    files.length ? `Files that came along and are in the project now: ${files.map((f) => f.path).join(", ")}` : "",
    digest,
    "</handed_over_from_chat>",
  ]
    .filter(Boolean)
    .join("\n\n");

  const asked: ChatMessage = { id: uuid(), role: "user", content: request, createdAt: Date.now() };
  const answer: ChatMessage = {
    id: uuid(),
    role: "assistant",
    content: "",
    parentId: asked.id,
    createdAt: Date.now() + 1,
    handoff: { projectId, state: "working" },
  };
  await store().addMessage(asked, true, chatId);
  await store().addMessage(answer, true, chatId);
  return {
    projectId,
    from: { chat: chatId, message: answer.id, title: chat.title },
    files: [...files, { path: record, data: toMarkdown(chat, [...path], (id) => getModelById(id ?? "")?.name ?? "Atlas") }],
    context,
  };
}
