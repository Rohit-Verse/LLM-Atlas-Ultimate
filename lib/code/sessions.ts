"use client";

/**
 * Atlas Code conversations, each belonging to one project.
 *
 * They now live in the `atlas-code` database next to the project's files, so
 * a session always reopens on the files it was about. They used to live in
 * localStorage (capped at 20, and liable to hit the quota with one long run)
 * or Supabase, and were global: reopening one showed a conversation about
 * files the workspace no longer had. `takeLegacySessions` moves the old
 * localStorage ones into the first project once.
 *
 * Shaped so account sync can be added later: a session is one self-contained
 * row.
 */

import type { ChatMessage as RouterMsg } from "@/lib/router";
import type { TraceEvent } from "@/lib/engine/types";
import { liftUiEventsToTrace } from "@/lib/engine/trace";
import type { Todo } from "./engine/turn";
import {
  deleteSession,
  getSession,
  listSessions,
  saveSession,
  type StoredSession,
} from "./project/repo";

export interface CodeSessionMeta {
  id: string;
  projectId: string;
  name: string;
  modelId: string;
  mode: string;
  createdAt: number;
  updatedAt: number;
}

export interface CodeSessionState {
  trace: TraceEvent[];
  history: RouterMsg[];
  todos?: Todo[];
}

type Row = StoredSession<CodeSessionMeta, CodeSessionState>;

export const codeSessions = {
  async list(projectId: string): Promise<CodeSessionMeta[]> {
    return (await listSessions<CodeSessionMeta>(projectId)).map((r) => r.meta);
  },
  async load(id: string): Promise<{ meta: CodeSessionMeta; state: CodeSessionState } | null> {
    const row = await getSession<CodeSessionMeta, CodeSessionState>(id);
    return row ? { meta: row.meta, state: row.state } : null;
  },
  async save(meta: CodeSessionMeta, state: CodeSessionState): Promise<void> {
    const row: Row = { id: meta.id, projectId: meta.projectId, updatedAt: meta.updatedAt, meta, state };
    await saveSession(row);
  },
  async rename(id: string, name: string): Promise<void> {
    const row = await getSession<CodeSessionMeta, CodeSessionState>(id);
    if (row) await saveSession({ ...row, meta: { ...row.meta, name } });
  },
  async remove(id: string): Promise<void> {
    await deleteSession(id);
  },
};

const LEGACY_INDEX = "atlas-code-sessions";
const legacyKey = (id: string) => `atlas-code-session:${id}`;

/**
 * The sessions the old localStorage driver kept, removed from localStorage as
 * they are read. Each comes back re-homed in `projectId`.
 */
export function takeLegacySessions(projectId: string): { meta: CodeSessionMeta; state: CodeSessionState }[] {
  if (typeof localStorage === "undefined") return [];
  let index: Omit<CodeSessionMeta, "projectId">[] = [];
  try {
    index = JSON.parse(localStorage.getItem(LEGACY_INDEX) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(index) || index.length === 0) return [];
  const out: { meta: CodeSessionMeta; state: CodeSessionState }[] = [];
  for (const m of index) {
    try {
      const raw = localStorage.getItem(legacyKey(m.id));
      const s = raw ? JSON.parse(raw) : null;
      if (s && Array.isArray(s.trace ?? s.events)) {
        out.push({
          meta: { ...m, projectId },
          state: { trace: s.trace ?? liftUiEventsToTrace(s.events), history: Array.isArray(s.history) ? s.history : [] },
        });
      }
      localStorage.removeItem(legacyKey(m.id));
    } catch {
      /* one bad row does not stop the rest */
    }
  }
  try {
    localStorage.removeItem(LEGACY_INDEX);
  } catch {
    /* ignore */
  }
  return out;
}

/** Kept for `invalidateRepos`: sessions are local now, so there is no driver to re-pick. */
export function resetCodeSessionsRepo(): void {}
