"use client";

import { create } from "zustand";
import type { Attachment } from "@/lib/chat/types";

/** The parts of the one Settings window. */
export type SettingsSection = "general" | "keys" | "memory" | "skills" | "connectors" | "code" | "computer" | "voice" | "shortcuts" | "plan";

/** What can be opened over any page: Settings, and Ask Atlas beside it. */
interface Panels {
  /** Null is closed. */
  settings: SettingsSection | null;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  /** Puts something into the message box on screen. Null when there is none. */
  intoMessage: ((what: { text?: string; attachment?: Attachment }) => void) | null;
  ask: boolean;
  setAsk: (open: boolean) => void;
  /** Talking instead of typing. */
  voice: boolean;
  setVoice: (on: boolean) => void;
}

export const usePanels = create<Panels>()((set) => ({
  settings: null,
  openSettings: (section = "general") => set({ settings: section }),
  closeSettings: () => set({ settings: null }),
  intoMessage: null,
  ask: false,
  setAsk: (ask) => set({ ask }),
  voice: false,
  setVoice: (voice) => set({ voice }),
}));
