"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  activate,
  close,
  drop,
  groupWith,
  groupsOf,
  isShown,
  open,
  place,
  resize,
  restore,
  threadOnly,
  toggleMax,
  type Layout,
  type PaneId,
  type Zone,
} from "./layout";

/**
 * The panes each conversation (Chat) or project (Code) has open.
 *
 * Kept per key, so coming back to a project finds its terminal where it was
 * left and a quick question never opens onto another one's six panes. A key
 * with nothing stored starts with only the conversation.
 */

export type Surface = "chat" | "code";

/** Every pane a surface can show; anything else in storage is dropped. */
export const SURFACE_PANES: Record<Surface, readonly PaneId[]> = {
  chat: ["thread", "preview", "browser", "files", "changes", "terminal", "plan", "tasks", "side"],
  code: ["thread", "browser", "files", "changes", "terminal", "plan", "tasks", "side"],
};

/** The key of a conversation that has not been created yet. */
export const newKey = (surface: Surface) => `${surface}:new`;
export const keyFor = (surface: Surface, id: string | null | undefined) => (id ? `${surface}:${id}` : newKey(surface));
const surfaceOf = (key: string): Surface => (key.startsWith("code:") ? "code" : "chat");

/** Stored layouts. The oldest go first: they are the ones nobody returns to. */
const KEEP = 40;

interface Stored {
  layout: Layout;
  at: number;
}

interface WorkbenchState {
  layouts: Record<string, Stored>;
  /** How much of the width the conversation keeps when a first pane opens beside it. */
  share: Record<Surface, number>;
  /** What was last brought forward, which is what a narrow window shows. Not kept. */
  front: Record<string, PaneId>;
  /** The window has room for one thing at a time. Not kept. */
  narrow: boolean;
  setNarrow: (narrow: boolean) => void;
  update: (key: string, next: (l: Layout) => Layout) => void;
  openPane: (key: string, pane: PaneId) => void;
  closePane: (key: string, pane: PaneId) => void;
  /** Open it, bring it to the front, or close it when it already is. */
  togglePane: (key: string, pane: PaneId) => void;
  showPane: (key: string, pane: PaneId) => void;
  dropPane: (key: string, pane: PaneId, groupId: string, zone: Zone) => void;
  resizeAt: (key: string, splitId: string, index: number, at: number) => void;
  maximise: (key: string, pane: PaneId) => void;
  /** A conversation got its id: what was open while it had none goes with it. */
  adopt: (from: string, to: string) => void;
  forget: (key: string) => void;
}

const EMPTY = threadOnly();

export const layoutOf = (s: Pick<WorkbenchState, "layouts">, key: string): Layout => s.layouts[key]?.layout ?? EMPTY;

/** What the person sees of it: in a narrow window an open pane can be behind the conversation. */
export function onScreen(s: Pick<WorkbenchState, "layouts" | "front" | "narrow">, key: string): Layout {
  const layout = layoutOf(s, key);
  return s.narrow ? stacked(layout, s.front[key] ?? null) : layout;
}

const isThreadOnly = (l: Layout) => l.root.kind === "group" && l.root.tabs.length === 1;

function prune(layouts: Record<string, Stored>): Record<string, Stored> {
  const keys = Object.keys(layouts);
  if (keys.length <= KEEP) return layouts;
  const kept = keys.sort((a, b) => layouts[b].at - layouts[a].at).slice(0, KEEP);
  return Object.fromEntries(kept.map((k) => [k, layouts[k]]));
}

/** The conversation's share when it sits beside everything else, or null in any other arrangement. */
function threadShare(layout: Layout): number | null {
  const at = place(layout).groups.find((g) => g.group.tabs.includes("thread"));
  return at && at.rect.h === 1 && at.rect.w < 1 ? at.rect.w : null;
}

export const useWorkbench = create<WorkbenchState>()(
  persist(
    (set, get) => ({
      layouts: {},
      share: { chat: 0.44, code: 0.42 },
      front: {},
      narrow: false,
      setNarrow: (narrow) => set((s) => (s.narrow === narrow ? s : { narrow })),

      update: (key, next) =>
        set((s) => {
          const before = layoutOf(s, key);
          const after = next(before);
          if (after === before) return s;
          const layouts = { ...s.layouts };
          // Nothing but the conversation is what a missing entry means.
          if (isThreadOnly(after) && !after.max) delete layouts[key];
          else layouts[key] = { layout: after, at: Date.now() };
          return { layouts: prune(layouts) };
        }),

      openPane: (key, pane) => {
        get().update(key, (l) => open(l, pane, get().share[surfaceOf(key)]));
        set((s) => ({ front: { ...s.front, [key]: pane } }));
      },
      closePane: (key, pane) => {
        get().update(key, (l) => close(l, pane));
        set((s) => (s.front[key] === pane ? { front: { ...s.front, [key]: "thread" } } : s));
      },
      togglePane: (key, pane) => {
        if (isShown(onScreen(get(), key), pane)) get().closePane(key, pane);
        else get().openPane(key, pane);
      },
      showPane: (key, pane) => {
        get().update(key, (l) => activate(l, pane));
        set((s) => ({ front: { ...s.front, [key]: pane } }));
      },
      dropPane: (key, pane, groupId, zone) => get().update(key, (l) => drop(l, pane, groupId, zone)),

      resizeAt: (key, splitId, index, at) => {
        get().update(key, (l) => resize(l, splitId, index, at));
        const share = threadShare(layoutOf(get(), key));
        if (share !== null) set((s) => ({ share: { ...s.share, [surfaceOf(key)]: share } }));
      },

      maximise: (key, pane) => get().update(key, (l) => toggleMax(l, pane)),

      adopt: (from, to) =>
        set((s) => {
          const held = s.layouts[from];
          if (!held || from === to) return s;
          const { [from]: _gone, ...rest } = s.layouts;
          return { layouts: rest[to] ? rest : { ...rest, [to]: { ...held, at: Date.now() } } };
        }),

      forget: (key) =>
        set((s) => {
          if (!s.layouts[key]) return s;
          const { [key]: _gone, ...rest } = s.layouts;
          return { layouts: rest };
        }),
    }),
    {
      name: "atlas-workbench",
      version: 1,
      // What was maximised belongs to the moment, so it is not kept.
      partialize: (s) => ({
        share: s.share,
        layouts: Object.fromEntries(
          Object.entries(s.layouts).map(([k, v]) => [k, { ...v, layout: { ...v.layout, max: null } }]),
        ),
      }),
      merge: (stored, current) => {
        const from = (stored ?? {}) as Partial<Pick<WorkbenchState, "layouts" | "share">>;
        const layouts: Record<string, Stored> = {};
        for (const [key, v] of Object.entries(from.layouts ?? {})) {
          const layout = restore(v?.layout, SURFACE_PANES[surfaceOf(key)]);
          if (layout && !isThreadOnly(layout)) layouts[key] = { layout, at: Number(v.at) || 0 };
        }
        const share = { ...current.share };
        for (const s of ["chat", "code"] as const) {
          const v = from.share?.[s];
          if (typeof v === "number" && v > 0.15 && v < 0.85) share[s] = v;
        }
        return { ...current, layouts, share };
      },
    },
  ),
);

/**
 * The same panes as one stack of tabs, for a window too narrow to split.
 * The conversation is first; whatever was opened last is in front.
 */
export function stacked(layout: Layout, front: PaneId | null): Layout {
  const tabs: PaneId[] = ["thread", ...groupsOf(layout).flatMap((g) => g.tabs).filter((t) => t !== "thread")];
  const active = front && tabs.includes(front) ? front : "thread";
  return { root: { kind: "group", id: "stack", tabs, active }, max: null };
}

/** The group a pane is in, for a caller that wants to place something next to it. */
export const groupIdOf = (layout: Layout, pane: PaneId): string | null => groupWith(layout, pane)?.id ?? null;
