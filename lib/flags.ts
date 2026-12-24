// Feature flags: a feature that is not ready for everyone lands behind one, and
// the flag is deleted once the feature ships. Only flags something reads belong
// here: one nothing reads is a switch in settings that does nothing.
//
// Pure definitions only — user overrides live in lib/store/flags-store.ts.

export interface FlagDef {
  label: string;
  description: string;
  /** Effective value when the user has not overridden it. */
  defaultOn: boolean;
}

export const FLAG_DEFS = {
  voiceLexicon: {
    label: "Voice vocabulary",
    description:
      "Correct model names, benchmarks and prices in what the microphone heard, using the catalog as the vocabulary. Only corrects an unambiguous match.",
    defaultOn: false,
  },
  voiceCommands: {
    label: "Voice control",
    description:
      "Let spoken commands operate Atlas — open a module, pick models, filter a list. Navigation happens straight away; anything that saves or changes your data is read back and waits for a yes.",
    defaultOn: false,
  },
} as const satisfies Record<string, FlagDef>;

export type FlagId = keyof typeof FLAG_DEFS;

export const FLAG_IDS = Object.keys(FLAG_DEFS) as FlagId[];
