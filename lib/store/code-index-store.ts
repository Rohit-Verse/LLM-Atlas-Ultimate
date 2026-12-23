"use client";

import { create } from "zustand";
import { listProjects, type ProjectMeta, type TaskMeta } from "@/lib/code/project/repo";
import { onSessionsChanged } from "@/lib/code/sessions";

/**
 * Every project in this browser and the tasks in each, for the list beside
 * Code. The files and what was said stay in the database until one is opened.
 */
interface CodeIndex {
  /** Null until read. */
  projects: ProjectMeta[] | null;
  error: string | null;
  load: () => Promise<void>;
}

let watching = false;

export const useCodeIndex = create<CodeIndex>((set, get) => ({
  projects: null,
  error: null,
  async load() {
    if (!watching) {
      watching = true;
      onSessionsChanged(() => void get().load());
    }
    try {
      set({ projects: await listProjects(), error: null });
    } catch (e) {
      set({ projects: get().projects ?? [], error: (e as Error).message });
    }
  },
}));

export type Task = TaskMeta & { project: ProjectMeta };

/** Every task of every project, newest first. */
export function allTasks(projects: readonly ProjectMeta[]): Task[] {
  return projects
    .flatMap((project) => (project.tasks ?? []).map((t) => ({ ...t, project })))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
