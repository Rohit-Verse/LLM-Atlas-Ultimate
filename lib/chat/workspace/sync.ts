/**
 * A chat's files and their history, kept in step.
 *
 * Atlas works on the files themselves (`repo.ts`). What can be gone back to is
 * a version of each (`artifact-repo.ts`), which is also what the preview shows.
 * A file changes in three ways: written in a reply, by a tool, or by the person.
 * Whichever it was, it ends up in both, through here.
 */
import { filesIn, isExcerpt, titleIn, type ArtifactMatch } from "../artifact-extract";
import { listArtifactsForConversation, listVersions, pathOf, recordVersion, renameArtifact } from "../artifact-repo";
import type { ArtifactType } from "../artifact-sandbox";
import { defaultPath, fileKind } from "../file-kinds";
import { writtenText } from "../parts";
import type { ChatMessage } from "../types";
import { toRelativePath, toWorkspacePath } from "./fs";
import { workspaceRepo } from "./repo";

export interface NewFile {
  path: string;
  code: string;
  kind?: ArtifactType;
  lang?: string;
  title?: string;
  /** The reply it was written in. Writing it again there changes that version instead of adding one. */
  messageId?: string;
  /** Its end is missing. */
  truncated?: boolean;
}

/** Keep one file: as it is now, and as a version. */
export async function keepFile(conversationId: string, file: NewFile): Promise<void> {
  const { kind, lang } = fileKind(file.path);
  await recordVersion({
    conversationId,
    messageId: file.messageId,
    path: file.path,
    kind: file.kind ?? kind,
    lang: file.lang ?? lang,
    title: file.title ?? titleIn(file.path, file.code) ?? file.path,
    code: file.code,
    ...(file.truncated ? { truncated: true } : {}),
  });
  const at = toWorkspacePath(file.path);
  if (at) await (await workspaceRepo()).writeFile(conversationId, at, file.code);
}

/**
 * Keep what a reply wrote in its text, as it is there.
 *
 * `parts` are those that only show a part: their files stay as they are, and
 * the model can still be told. One that its tool has changed (`toolWrote`) is
 * often printed again after that, shortened: that is a copy and not the file.
 */
export async function keepWritten(conversationId: string, messageId: string, files: readonly ArtifactMatch[], toolWrote: readonly string[] = []): Promise<{ kept: string[]; parts: ArtifactMatch[] }> {
  const kept: string[] = [];
  const parts: ArtifactMatch[] = [];
  if (!files.length) return { kept, parts };
  const now = new Map((await (await workspaceRepo()).listFiles(conversationId)).map((f) => [toRelativePath(f.path), f.content]));
  for (const f of files) {
    const had = now.get(f.path);
    if (!f.code.trim() || had === f.code) continue;
    if (had !== undefined && isExcerpt(f.code, had)) {
      parts.push(f);
      continue;
    }
    if (had !== undefined && toolWrote.includes(f.path) && f.code.length < had.length * 0.9) continue;
    // One whose end is missing is kept too, and says so: it is most of a page.
    await keepFile(conversationId, { path: f.path, code: f.code, kind: f.type, lang: f.lang, title: f.title, messageId, truncated: f.complete === false });
    kept.push(f.path);
  }
  return { kept, parts };
}

/** The files a reply made or changed: those it has a version of. */
export async function changedBy(conversationId: string, messageId: string): Promise<string[]> {
  const out: string[] = [];
  for (const rec of await listArtifactsForConversation(conversationId)) {
    if ((await listVersions(rec.id)).some((v) => v.messageId === messageId)) out.push(pathOf(rec));
  }
  return out;
}

/** A version of every file that changed since its last one, from the reply that changed it. Returns which those were. */
export async function keepVersions(conversationId: string, messageId?: string): Promise<string[]> {
  const files = await (await workspaceRepo()).listFiles(conversationId);
  const changed: string[] = [];
  for (const f of files) {
    // Made and not filled yet: nothing to go back to.
    if (!f.content.trim()) continue;
    const path = toRelativePath(f.path);
    const { kind, lang } = fileKind(path);
    const was = await newest(conversationId, path);
    if (was === f.content) continue;
    await recordVersion({ conversationId, messageId, path, kind, lang, title: titleIn(path, f.content) ?? path, code: f.content });
    changed.push(path);
  }
  return changed;
}

async function newest(conversationId: string, path: string): Promise<string | undefined> {
  const rec = (await listArtifactsForConversation(conversationId)).find((r) => pathOf(r) === path);
  return rec && (await listVersions(rec.id)).at(-1)?.code;
}

/**
 * Bring what is only in the history into the files, so Atlas can work on it.
 *
 * For chats from before the two were one, and for one that was written on
 * another device: its messages came along, and its pages were found in them.
 */
export async function adoptFiles(conversationId: string): Promise<void> {
  const records = await listArtifactsForConversation(conversationId);
  if (!records.length) return;
  const repo = await workspaceRepo();
  const files = new Map((await repo.listFiles(conversationId)).map((f) => [toRelativePath(f.path), f]));
  for (const rec of records) {
    let path = pathOf(rec);
    const versions = await listVersions(rec.id);
    // Gone back to an earlier one, as that used to work: the later ones were kept and it pointed at this.
    const now = versions.find((v) => v.versionNumber === rec.currentVersion) ?? versions.at(-1);
    if (!now?.code.trim()) continue;
    // A report used to be filed as `index.html` when it had no name.
    if (fileKind(path).kind !== rec.kind && rec.kind !== "code") {
      const better = defaultPath(rec.kind, now.lang);
      if ((await renameArtifact(conversationId, path, better)).ok) path = better;
    }
    const at = toWorkspacePath(path);
    const have = files.get(path);
    if (!at || (have && (have.updatedAt >= rec.updatedAt || have.content === now.code))) continue;
    await repo.writeFile(conversationId, at, now.code);
  }
}

/**
 * Find the files of a chat that has none in its messages.
 *
 * One that was written before files were kept, or on another device: only its
 * messages came along. One whose files were all deleted stays empty.
 */
export async function filesFromMessages(conversationId: string, messages: readonly ChatMessage[]): Promise<boolean> {
  const written = messages.filter((m) => m.role === "assistant" && !m.error).map((m) => ({ id: m.id, files: filesIn(writtenText(m)) })).filter((m) => m.files.length);
  if (!written.length) return false;
  if ((await listArtifactsForConversation(conversationId, { includeDeleted: true })).length) return false;
  if ((await (await workspaceRepo()).listFiles(conversationId)).length) return false;
  for (const m of written) {
    for (const f of m.files) {
      if (f.code.trim()) await keepFile(conversationId, { path: f.path, code: f.code, kind: f.type, lang: f.lang, title: f.title, messageId: m.id, truncated: f.complete === false });
    }
  }
  return true;
}

/** Make an earlier version the newest one. The ones in between stay. */
export async function restoreVersion(conversationId: string, path: string, versionNumber: number): Promise<boolean> {
  const rec = (await listArtifactsForConversation(conversationId)).find((r) => pathOf(r) === path);
  const old = rec && (await listVersions(rec.id)).find((v) => v.versionNumber === versionNumber);
  if (!old) return false;
  await keepFile(conversationId, { path, code: old.code, kind: old.kind, lang: old.lang, title: old.title });
  return true;
}
