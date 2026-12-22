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
  chatEscalation: {
    label: "Chat → Code escalation",
    description: "Promote a chat (context, attachments, artifacts) into an Atlas Code task.",
    defaultOn: false,
  },
  turnActions: {
    label: "Carry tool history",
    description:
      "Append a one-line record of what each recent turn did to its assistant message, so the model can see across turns what it already built. Bounded to 2000 characters per request.",
    defaultOn: false,
  },
  atlasDock: {
    label: "Ask Atlas anywhere",
    description:
      "A summonable agent panel on every screen that can see what is on the page. Opens from the marker at the right edge, or with ⌘J.",
    // The one flag in this file that ships on, per Part E's own rule: a depth
    // item flips default-on once its phase passes verification, and this one
    // was driven live in a browser end to end - retrieval, tool calls, the
    // sub-agent fan-out, and the approval gate in both directions. It is also
    // the flag whose whole purpose is to be reachable from anywhere, which a
    // control nobody can find is not.
    defaultOn: true,
  },
  voiceLexicon: {
    label: "Voice vocabulary",
    description:
      "Correct model names, benchmarks and prices in what the microphone heard, using the catalog as the vocabulary. Only corrects an unambiguous match.",
    defaultOn: false,
  },
  voiceMode: {
    label: "Voice conversation",
    description:
      "A spoken conversation: the answer is read aloud as it is written, and talking over it interrupts. Answers are shorter and skip anything that only makes sense on screen.",
    defaultOn: false,
  },
  voiceCommands: {
    label: "Voice control",
    description:
      "Let spoken commands operate Atlas — open a module, pick models, filter a list. Navigation happens straight away; anything that saves or changes your data is read back and waits for a yes.",
    defaultOn: false,
  },
  voiceWake: {
    label: "Hey Atlas",
    description:
      "Listen for the words \"Hey Atlas\" while the app is open, so a conversation can be started without touching anything. Recognition runs in your browser and nothing is recorded, but the microphone is live on every page while this is on.",
    defaultOn: false,
  },
} as const satisfies Record<string, FlagDef>;

export type FlagId = keyof typeof FLAG_DEFS;

export const FLAG_IDS = Object.keys(FLAG_DEFS) as FlagId[];
