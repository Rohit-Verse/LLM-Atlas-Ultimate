/** The code of a project, for a chat that is asked about it. Chat reads it; Code changes it. */

import { getProject, readProjectFiles } from "@/lib/code/project/repo";
import type { ProjectText } from "./files";

/** Written by tools, for tools. */
const NOT_FOR_READING = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|\.atlas\/)|\.(min\.(js|css)|map|svg)$/;
const MOST_CHARS = 300_000;

export async function codeOfProject(projectId: string): Promise<ProjectText[]> {
  const meta = await getProject(projectId);
  // The files of a folder on this computer are there, and not here.
  if (!meta || meta.local) return [];
  const files = await readProjectFiles(projectId);
  return Object.entries(files)
    .filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length <= MOST_CHARS && !NOT_FOR_READING.test(e[0]))
    .map(([name, text]) => ({ name, text }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
