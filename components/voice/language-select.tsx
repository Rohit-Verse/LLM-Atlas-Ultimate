"use client";

/** The language to listen for and talk in. One choice for the voice screen, dictating and reading aloud. */

import { LANGUAGES } from "@/lib/language";
import { useVoiceStore } from "@/lib/store/voice-store";
import { cn } from "@/lib/utils";

export function LanguageSelect({ className, onPicked }: { className?: string; onPicked?: () => void }) {
  const language = useVoiceStore((s) => s.language);
  const set = useVoiceStore((s) => s.set);
  return (
    <select
      aria-label="Spoken language"
      value={language}
      onChange={(e) => {
        // A voice picked for one language is of no use to another.
        set({ language: e.target.value, voiceUri: "" });
        onPicked?.();
      }}
      className={cn(
        "h-9 max-w-44 rounded-lg border border-border bg-surface px-2 text-sm text-foreground transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        className,
      )}
    >
      <option value="">Automatic</option>
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code}>
          {l.own === l.name ? l.name : `${l.own} (${l.name})`}
        </option>
      ))}
    </select>
  );
}
