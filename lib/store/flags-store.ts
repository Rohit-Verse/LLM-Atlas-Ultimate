"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { FLAG_DEFS, type FlagId } from "@/lib/flags";
import { flagAllowed } from "@/lib/billing/entitlements";
import { currentEntitlements, useEntitlements } from "./entitlements-store";

interface FlagsState {
  overrides: Partial<Record<FlagId, boolean>>;
  setFlag: (id: FlagId, on: boolean) => void;
  resetFlag: (id: FlagId) => void;
}

export const useFlagsStore = create<FlagsState>()(
  persist(
    (set) => ({
      overrides: {},
      setFlag: (id, on) => set((s) => ({ overrides: { ...s.overrides, [id]: on } })),
      resetFlag: (id) =>
        set((s) => {
          const { [id]: _drop, ...rest } = s.overrides;
          return { overrides: rest };
        }),
    }),
    { name: "atlas-flags" },
  ),
);

/**
 * Whether the user switched a flag on, regardless of plan. The Labs switches
 * show this; everything that acts on a flag uses `isEnabled` / `useFlag`.
 */
export function useFlagSwitch(id: FlagId): boolean {
  return useFlagsStore((s) => s.overrides[id] ?? FLAG_DEFS[id].defaultOn);
}

/**
 * Non-React check for engine/store callers: switched on AND allowed by the
 * plan. Flags that are not plan features (see FLAG_FEATURE) ignore the plan,
 * and on a deployment that sells no plans every flag is allowed.
 */
export function isEnabled(id: FlagId): boolean {
  const on = useFlagsStore.getState().overrides[id] ?? FLAG_DEFS[id].defaultOn;
  return on && flagAllowed(currentEntitlements(), id);
}

/** Reactive check for components. */
export function useFlag(id: FlagId): boolean {
  const on = useFlagSwitch(id);
  const ent = useEntitlements();
  return on && flagAllowed(ent, id);
}
