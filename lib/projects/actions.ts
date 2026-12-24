"use client";

/** What can be done with a project, wherever it is shown. */

import { MAX_ATTACHMENT_BYTES, parseAttachment } from "@/lib/chat/attachments";
import { uuid } from "@/lib/chat/types";
import { deleteProject as deleteCode, getProject, updateProject } from "@/lib/code/project/repo";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { useProjectsStore, type ProjectFile } from "@/lib/store/projects-store";
import { newProject } from "@/lib/code/project/actions";
import { PROJECT_TEMPLATES } from "@/lib/code/project/templates";
import { keyFor, useWorkbench } from "@/lib/workbench/store";
import { dropProjectFiles, filesOfProject, putProjectFiles, type StoredProjectFile } from "./files";

const records = () => useProjectsStore.getState();
const recordOf = (id: string) => records().projects.find((p) => p.id === id);

/** Files of the same name are replaced: it is the newer one that counts. */
async function keep(projectId: string, rows: StoredProjectFile[]): Promise<void> {
  await putProjectFiles(rows);
  const before = recordOf(projectId)?.files ?? [];
  const names = new Set(rows.map((r) => r.name));
  records().update(projectId, {
    files: [...before.filter((f) => !names.has(f.name)), ...rows.map((r): ProjectFile => ({ id: r.id, name: r.name, chars: r.text.length }))],
  });
  await dropProjectFiles(before.filter((f) => names.has(f.name)).map((f) => f.id));
}

/** Read files and keep them whole. What could not be taken comes back with the reason. */
export async function addProjectFiles(projectId: string, files: readonly File[]): Promise<string[]> {
  const refused: string[] = [];
  for (const file of files) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      refused.push(`${file.name} is larger than 30 MB`);
      continue;
    }
    const read = await parseAttachment(file, Infinity);
    if (read.failed) refused.push(read.text ?? `${file.name} could not be read`);
    else if (read.kind === "image" || !read.text) refused.push(`${file.name} has no text in it to search`);
    else await keep(projectId, [{ id: uuid(), projectId, name: file.name, text: read.text, file: read.file }]);
  }
  return refused;
}

export async function removeProjectFile(projectId: string, fileId: string): Promise<void> {
  records().update(projectId, { files: (recordOf(projectId)?.files ?? []).filter((f) => f.id !== fileId) });
  await dropProjectFiles([fileId]);
}

/** The files of a record from before they had a place of their own, moved there. What cannot be moved stays where it is. */
export async function settleOldFiles(projectId: string): Promise<void> {
  const old = recordOf(projectId)?.files.filter((f) => f.text !== undefined) ?? [];
  if (!old.length) return;
  await putProjectFiles(old.map((f) => ({ id: f.id, projectId, name: f.name, text: f.text! })));
  const moved = new Set(old.map((f) => f.id));
  records().update(projectId, {
    files: (recordOf(projectId)?.files ?? []).map((f) => {
      if (!moved.has(f.id)) return f;
      const { text: _, ...rest } = f;
      return rest;
    }),
  });
}

/** Every file of a project, whole, in the order it was given them. */
export async function readProjectFiles(projectId: string): Promise<StoredProjectFile[]> {
  await settleOldFiles(projectId).catch(() => {});
  const listed = recordOf(projectId)?.files ?? [];
  if (!listed.length) return [];
  const stored = new Map((await filesOfProject(projectId).catch(() => [])).map((f) => [f.id, f]));
  return listed.flatMap((f) => stored.get(f.id) ?? (f.text !== undefined ? { id: f.id, projectId, name: f.name, text: f.text } : []));
}

/** A project has one name, wherever it is changed. */
export async function renameProject(id: string, name: string): Promise<void> {
  if (recordOf(id)) records().update(id, { name });
  if (useCodeIndex.getState().projects?.some((p) => p.id === id)) {
    await updateProject(id, { name });
    await useCodeIndex.getState().load();
  }
}

/** The project with its files, code and coding tasks. Its chats stay, and belong to none. */
export async function deleteWholeProject(id: string): Promise<void> {
  const { useChatStore } = await import("@/lib/store/chat-store");
  const chats = useChatStore.getState();
  for (const c of chats.conversations) if (c.projectId === id) await chats.setProject(c.id, null);
  const files = await filesOfProject(id).catch(() => []);
  await dropProjectFiles(files.map((f) => f.id)).catch(() => {});
  records().remove(id);
  if (await getProject(id)) {
    // Let go of first, or what is still open would write its files again.
    const { useCodeStore } = await import("@/lib/store/code-store");
    if (useCodeStore.getState().project?.id === id) await useCodeStore.getState().close();
    await deleteCode(id);
  }
  useWorkbench.getState().forget(keyFor("code", id));
  await useCodeIndex.getState().load();
}

/** The code of a project, made empty when it has none yet. */
export async function codeFor(id: string): Promise<void> {
  if (await getProject(id)) return;
  await newProject(recordOf(id)?.name ?? "New project", "empty", PROJECT_TEMPLATES.find((t) => t.id === "empty")!.files, undefined, id);
}
