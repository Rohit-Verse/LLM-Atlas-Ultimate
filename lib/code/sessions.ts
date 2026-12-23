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
import type { ChangeRecord } from "./tools";
import {
  deleteSession,
  getSession,
  listSessions,
  saveSession,
  type StoredSession,
  type TaskMeta,
} from "./project/repo";

export type CodeSessionMeta = TaskMeta;

type Listener = () => void;
const listeners = new Set<Listener>();
/** Told when a conversation is saved, renamed or removed, for lists of them. */
export function onSessionsChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

export interface CodeSessionState {
  trace: TraceEvent[];
  history: RouterMsg[];
  todos?: Todo[];
  /** Changes the trace does not hold: the person's own edits, and what was put back. */
  own?: ChangeRecord[];
  /** Up to when each file's changes were accepted. */
  kept?: Record<string, number>;
}

const tracedChanges = (trace: readonly TraceEvent[]): ChangeRecord[] =>
  trace.flatMap((e) => (e.kind === "tool" ? (e.changes ?? (e.change ? [e.change] : [])) : []));

/** The changes a trace does not already hold. */
export function ownChanges(changes: readonly ChangeRecord[], trace: readonly TraceEvent[]): ChangeRecord[] {
  const traced = new Set(tracedChanges(trace).map((c) => c.id));
  return changes.filter((c) => !traced.has(c.id));
}

/** Every change of a conversation that has not been accepted yet, oldest first. */
export function changesOf(state: Pick<CodeSessionState, "trace" | "own" | "kept">): ChangeRecord[] {
  const kept = state.kept ?? {};
  return [...tracedChanges(state.trace), ...(state.own ?? [])]
    .filter((c) => c.ts > (kept[c.path] ?? 0))
    .sort((a, b) => a.ts - b.ts);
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
    changed();
  },
  async rename(id: string, name: string): Promise<void> {
    const row = await getSession<CodeSessionMeta, CodeSessionState>(id);
    if (row) await saveSession({ ...row, meta: { ...row.meta, name } });
    changed();
  },
  async remove(id: string): Promise<void> {
    await deleteSession(id);
    changed();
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
