"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { uuid } from "@/lib/chat/types";
import { followOtherWindows } from "@/lib/store/other-windows";

/** What is known of a file without opening it. What it says is in `lib/projects/files.ts`. */
export interface ProjectFile {
  id: string;
  name: string;
  /** How much text there is in it. */
  chars: number;
  /** Only its beginning was kept, by an Atlas that cut them. */
  cut?: boolean;
  /** What it says, on a record from before the texts had a place of their own. `settleOldFiles` moves it there. */
  text?: string;
}

/** Something to know in every chat and task of a project. */
export interface ProjectNote {
  id: string;
  text: string;
}

/**
 * What a project is told and given. The chats in it name it (`projectId`), and
 * its code, when it has any, is the project of the same id in `atlas-code`.
 * `lib/projects/join.ts` puts the two together.
 */
export interface Project {
  id: string;
  name: string;
  instructions: string;
  files: ProjectFile[];
  notes: ProjectNote[];
  createdAt: number;
  updatedAt: number;
}

interface ProjectsState {
  projects: Project[];
  create: (name: string) => string;
  /** The record of a project that so far had only code. */
  ensure: (id: string, name: string) => void;
  update: (id: string, patch: Partial<Pick<Project, "name" | "instructions" | "files">>) => void;
  remember: (id: string, text: string) => void;
  forget: (id: string, noteId: string) => void;
  remove: (id: string) => void;
}

const blank = (id: string, name: string): Project => {
  const now = Date.now();
  return { id, name: name.trim() || "New project", instructions: "", files: [], notes: [], createdAt: now, updatedAt: now };
};

export const useProjectsStore = create<ProjectsState>()(
  persist(
    (set, get) => {
      const change = (id: string, to: (p: Project) => Partial<Project>) =>
        set((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, ...to(p), updatedAt: Date.now() } : p)) }));
      return {
        projects: [],
        create: (name) => {
          const id = uuid();
          set((s) => ({ projects: [blank(id, name), ...s.projects] }));
          return id;
        },
        ensure: (id, name) => {
          if (!get().projects.some((p) => p.id === id)) set((s) => ({ projects: [blank(id, name), ...s.projects] }));
        },
        update: (id, patch) => change(id, () => patch),
        remember: (id, text) => {
          const said = text.trim();
          if (said) change(id, (p) => (p.notes.some((n) => n.text.toLowerCase() === said.toLowerCase()) ? {} : { notes: [...p.notes, { id: uuid(), text: said }] }));
        },
        forget: (id, noteId) => change(id, (p) => ({ notes: p.notes.filter((n) => n.id !== noteId) })),
        remove: (id) => set((s) => ({ projects: s.projects.filter((p) => p.id !== id) })),
      };
    },
    {
      name: "atlas-chat-projects",
      version: 1,
      migrate: (old) => {
        const state = old as { projects?: (Omit<Project, "notes" | "files"> & { files?: { id: string; name: string; text?: string }[] })[] };
        return {
          projects: (state?.projects ?? []).map((p) => ({
            ...p,
            notes: [],
            files: (p.files ?? []).map((f) => ({ ...f, chars: f.text?.length ?? 0, ...(f.text?.length === OLD_CUT ? { cut: true } : {}) })),
          })),
        } as unknown as ProjectsState;
      },
    },
  ),
);

followOtherWindows(useProjectsStore);

/** Where an earlier Atlas cut every file. */
const OLD_CUT = 20_000;
