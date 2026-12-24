"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

interface UIState {
  sidebarCollapsed: boolean;
  /** The conversation list beside Chat and Code. Hidden is hidden, not a rail of icons. */
  navHidden: boolean;
  activeModelId: string;
  /** Most-recently picked models, newest first. Powers the picker shortlist. */
  recentModelIds: string[];
  commandOpen: boolean;
  mobileNavOpen: boolean;
  toggleSidebar: () => void;
  setSidebarCollapsed: (v: boolean) => void;
  toggleNav: () => void;
  /** `byHand` is false when Atlas set it: a default, or the model an opened chat was using. */
  setActiveModel: (id: string, byHand?: boolean) => void;
  setCommandOpen: (v: boolean) => void;
  toggleCommand: () => void;
  setMobileNavOpen: (v: boolean) => void;
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      navHidden: false,
      // Empty, not a hardcoded id. Resolving a real default needs the catalog,
      // and importing it here would pull ~90 KB of models into the chunk the
      // always-mounted shell parses on every route. `<CatalogHeal>` fills this
      // in after hydration instead.
      activeModelId: "",
      recentModelIds: [],
      commandOpen: false,
      mobileNavOpen: false,
      toggleSidebar: () =>
        set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),
      toggleNav: () => set((s) => ({ navHidden: !s.navHidden })),
      setActiveModel: (id, byHand = true) =>
        set((s) => ({
          activeModelId: id,
          recentModelIds: id && byHand ? [id, ...s.recentModelIds.filter((x) => x !== id)].slice(0, 5) : s.recentModelIds,
        })),
      setCommandOpen: (v) => set({ commandOpen: v }),
      toggleCommand: () => set((s) => ({ commandOpen: !s.commandOpen })),
      setMobileNavOpen: (v) => set({ mobileNavOpen: v }),
    }),
    {
      name: "atlas-ui",
      // v2: the catalog became a daily-synced snapshot, so a persisted
      // `activeModelId` can name a model that no longer exists. Clearing it lets
      // `<CatalogHeal>` pick a live one; before this, a stale id left the topbar
      // stuck on "Select model" with no way to recover.
      // v3: until now a default was written down as if it had been picked. Where
      // it is the only model ever used here, nobody picked it: it was the default
      // of that day, and today's takes its place.
      version: 3,
      migrate: (state, version) => {
        const s = (state ?? {}) as Partial<UIState>;
        const never = (s.recentModelIds ?? []).every((id) => id === s.activeModelId);
        return (version < 2 || (version < 3 && never) ? { ...s, activeModelId: "", recentModelIds: [] } : s) as UIState;
      },
      partialize: (s) => ({
        sidebarCollapsed: s.sidebarCollapsed,
        navHidden: s.navHidden,
        activeModelId: s.activeModelId,
        recentModelIds: s.recentModelIds,
      }),
    },
  ),
);
