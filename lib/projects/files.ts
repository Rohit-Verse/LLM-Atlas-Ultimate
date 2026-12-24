/**
 * The files of a project, whole: what they say, and the files themselves.
 *
 * They used to be in localStorage with everything else about the project, cut
 * at 20,000 characters. The record in `lib/store/projects-store.ts` keeps their
 * names; the rest is here, in the `atlas-agent` database.
 */

import { BY_PROJECT, complete, openAgentDb, PROJECT_FILES, request } from "@/lib/agent-db";

export interface StoredProjectFile {
  id: string;
  projectId: string;
  name: string;
  text: string;
  /** As it was brought in. Missing on those from before it was kept. */
  file?: Blob;
}

/** A file as a model reads it. */
export interface ProjectText {
  name: string;
  text: string;
}

export async function putProjectFiles(rows: StoredProjectFile[]): Promise<void> {
  if (!rows.length) return;
  const tx = (await openAgentDb()).transaction(PROJECT_FILES, "readwrite");
  for (const r of rows) tx.objectStore(PROJECT_FILES).put(r);
  await complete(tx);
}

export async function getProjectFile(id: string): Promise<StoredProjectFile | undefined> {
  const tx = (await openAgentDb()).transaction(PROJECT_FILES, "readonly");
  return request(tx.objectStore(PROJECT_FILES).get(id) as IDBRequest<StoredProjectFile | undefined>);
}

export async function filesOfProject(projectId: string): Promise<StoredProjectFile[]> {
  const tx = (await openAgentDb()).transaction(PROJECT_FILES, "readonly");
  return request(tx.objectStore(PROJECT_FILES).index(BY_PROJECT).getAll(projectId) as IDBRequest<StoredProjectFile[]>);
}

export async function dropProjectFiles(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const tx = (await openAgentDb()).transaction(PROJECT_FILES, "readwrite");
  for (const id of ids) tx.objectStore(PROJECT_FILES).delete(id);
  await complete(tx);
}
