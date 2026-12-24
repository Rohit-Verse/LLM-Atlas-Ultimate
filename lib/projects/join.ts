import type { ProjectMeta } from "@/lib/code/project/repo";
import type { Project, ProjectFile, ProjectNote } from "@/lib/store/projects-store";

/** A project as a person knows it: what it was told and given, and its code. */
export interface WholeProject {
  id: string;
  name: string;
  instructions: string;
  files: ProjectFile[];
  notes: ProjectNote[];
  /** What coding tasks work on. Null until there was one. */
  code: ProjectMeta | null;
  updatedAt: number;
}

/** The one touched last comes first. */
export function joinProjects(records: readonly Project[], code: readonly ProjectMeta[]): WholeProject[] {
  const byId = new Map(code.map((c) => [c.id, c]));
  const known = new Set(records.map((r) => r.id));
  return [
    ...records.map((r): WholeProject => {
      const c = byId.get(r.id) ?? null;
      return { id: r.id, name: r.name, instructions: r.instructions, files: r.files, notes: r.notes, code: c, updatedAt: Math.max(r.updatedAt, c?.updatedAt ?? 0) };
    }),
    ...code.filter((c) => !known.has(c.id)).map((c): WholeProject => ({ id: c.id, name: c.name, instructions: "", files: [], notes: [], code: c, updatedAt: c.updatedAt })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
}
