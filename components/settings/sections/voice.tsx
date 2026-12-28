"use client";

/** How Atlas sounds and listens. Kept per device: what suits headphones does not suit a kitchen. */

import * as React from "react";
import { Check, Play } from "lucide-react";
import { Group, Row, SwitchRow } from "@/components/settings/parts";
import { IconButton } from "@/components/ui/icon-button";
import { Slider } from "@/components/ui/slider";
import { allModels } from "@/lib/catalog";
import { LanguageSelect } from "@/components/voice/language-select";
import { useFlag, useFlagsStore } from "@/lib/store/flags-store";
import { useVoiceStore } from "@/lib/store/voice-store";
import { cn } from "@/lib/utils";
import { intentHelp } from "@/lib/voice/intent";
import { phrasesIn } from "@/lib/voice/phrases";
import { howToSay, spokenLanguage, voiceNote, voicesToPick } from "@/lib/voice/speech-voice";
import { MAX_RATE, MIN_RATE, RATE_STEP } from "@/lib/voice/voices";

/** They come a moment after the page, so the first answer is often empty. */
function useVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>([]);
  React.useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const read = () => setVoices(window.speechSynthesis.getVoices());
    read();
    window.speechSynthesis.addEventListener("voiceschanged", read);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", read);
  }, []);
  return voices;
}

export function VoiceSection() {
  const v = useVoiceStore();
  const commands = useFlag("voiceCommands");
  const lexicon = useFlag("voiceLexicon");
  const setFlag = useFlagsStore((s) => s.setFlag);
  const voices = useVoices();
  const language = spokenLanguage(v.language, "", navigator.language);
  const best = React.useMemo(() => voicesToPick(voices, language, navigator.language).slice(0, 8), [voices, language]);
  const missing = voiceNote(voices, language);
  const help = React.useMemo(() => intentHelp({ models: allModels().map((m) => ({ id: m.id, name: m.name })) }), []);

  const hear = (id: string) => {
    window.speechSynthesis.cancel();
    const how = howToSay(phrasesIn(language)?.sample ?? "This is how I sound.", voices, language, id, navigator.language);
    if (!how) return;
    const u = new SpeechSynthesisUtterance(how.text);
    u.voice = voices.find((x) => (x.voiceURI ?? x.name) === id) ?? null;
    u.lang = how.lang;
    u.rate = v.rate;
    window.speechSynthesis.speak(u);
  };

  return (
    <>
      <Group title="Voice">
        <Row label="Language" note="What Atlas listens for and talks in. In Chrome on a computer, Automatic hears which one you speak. Elsewhere, choose it here. Written chat needs no setting.">
          <LanguageSelect />
        </Row>
        {missing && <p className="py-2 text-sm text-muted-foreground">{missing}</p>}
        {best.length === 0 ? (missing ? null : (
          <p className="py-2 text-sm text-muted-foreground">This browser brings no voices of its own. Atlas uses the one of your computer.</p>
        )) : (
          <ul className="mt-1">
            {best.map((x, i) => {
              const id = x.voiceURI ?? x.name;
              const on = v.voiceUri ? v.voiceUri === id : i === 0;
              return (
                <li key={id} className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => v.set({ voiceUri: id })}
                    className={cn(
                      "flex h-9 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                      on ? "bg-surface-2 text-foreground" : "text-soft hover:bg-surface-2/60",
                    )}
                  >
                    <span className="truncate">{x.name}</span>
                    {on && <Check className="size-4 shrink-0" aria-hidden />}
                  </button>
                  <IconButton label={`Hear ${x.name}`} onClick={() => hear(id)}>
                    <Play />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        )}
        <Row label="Speed" note="Or say “speak faster” and “slow down”.">
          <span className="flex w-48 items-center gap-3">
            <Slider min={MIN_RATE} max={MAX_RATE} step={RATE_STEP / 3} value={[v.rate]} onValueChange={([rate]) => v.set({ rate })} aria-label="Speed" />
            <span className="tnum w-11 text-right text-sm text-muted-foreground">{v.rate.toFixed(2)}×</span>
          </span>
        </Row>
      </Group>
      <Group title="While you talk">
        <SwitchRow label="Show the words" on={v.captions} onChange={() => v.set({ captions: !v.captions })} />
        <SwitchRow label="Listen for “Hey Atlas”" note="The microphone stays on while Atlas is open. Your browser listens for the words, and nothing is recorded." on={v.wakeWord} onChange={() => v.set({ wakeWord: !v.wakeWord })} />
        <SwitchRow label="Mend the names of models" note="When the microphone mishears one and it is clear which was meant." on={lexicon} onChange={() => setFlag("voiceLexicon", !lexicon)} />
        <SwitchRow label="Let me steer Atlas by voice" note="Open pages, pick models and start over by saying so." on={commands} onChange={() => setFlag("voiceCommands", !commands)} />
      </Group>
      {commands && (
        <Group title="What you can say">
          <dl className="mt-1 space-y-2.5">
            {help.map((g) => (
              <div key={g.group} className="text-sm sm:flex sm:gap-4">
                <dt className="w-32 shrink-0 text-muted-foreground">{g.group}</dt>
                <dd>{g.examples.map((x) => `“${x}”`).join(", ")}</dd>
              </div>
            ))}
          </dl>
        </Group>
      )}
    </>
  );
}
