"use client";

import * as React from "react";
import { toast } from "@/components/ui/toast";
import { useVoiceStore } from "@/lib/store/voice-store";
import { indianLanguageOf } from "@/lib/language";
import { howToSay, listenTag, voiceNote } from "@/lib/voice/speech-voice";
import { clampRate } from "@/lib/voice/voices";

// Voice I/O via the browser's Web Speech API — no key, no network round-trip to
// us. Dictation uses SpeechRecognition (Chrome/Edge/Safari); read-aloud uses
// speechSynthesis (broadly supported). Both degrade to `supported: false` where
// unavailable so the UI can hide the controls.

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
};

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  return (
    (window as any).SpeechRecognition ??
    (window as any).webkitSpeechRecognition ??
    null
  );
}

/** `near` is what stands in the box: whoever wrote in Bengali goes on in Bengali. */
export function useDictation(onText: (finalText: string) => void, near?: () => string) {
  const [listening, setListening] = React.useState(false);
  const [interim, setInterim] = React.useState("");
  const recRef = React.useRef<SpeechRecognitionLike | null>(null);
  const onTextRef = React.useRef(onText);
  onTextRef.current = onText;
  const nearRef = React.useRef(near);
  nearRef.current = near;

  // `useState(false)` + an effect, not a `useMemo` computed during render:
  // `getRecognitionCtor` reads `window`, which is absent during SSR and present
  // on the client, so a render-time computation renders "unsupported" on the
  // server and "supported" on the client's first pass - a guaranteed hydration
  // mismatch in every Chromium browser, since every one of them has
  // `webkitSpeechRecognition`. Found live: React discarding and re-rendering
  // the whole composer toggle row on every `/chat` load. Settling this in an
  // effect matches the server's render exactly, then updates after hydration,
  // which is the same pattern `useMediaQuery` already uses in this repo.
  const [supported, setSupported] = React.useState(false);
  React.useEffect(() => setSupported(getRecognitionCtor() !== null), []);

  const stop = React.useCallback(() => {
    recRef.current?.stop();
    setListening(false);
  }, []);

  const start = React.useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = listenTag(useVoiceStore.getState().language, nearRef.current?.() ?? "", navigator);
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e: any) => {
      let finalChunk = "";
      let interimChunk = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalChunk += r[0].transcript;
        else interimChunk += r[0].transcript;
      }
      if (finalChunk) onTextRef.current(finalChunk);
      setInterim(interimChunk);
    };
    // One that was put aside for another language has no more say.
    rec.onerror = () => {
      if (recRef.current !== rec) return;
      setListening(false);
      setInterim("");
    };
    rec.onend = () => {
      if (recRef.current !== rec) return;
      setListening(false);
      setInterim("");
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      /* already started */
    }
  }, []);

  React.useEffect(() => () => recRef.current?.abort(), []);

  /** Go on in the language that was just picked. */
  const restart = React.useCallback(() => {
    const old = recRef.current;
    recRef.current = null;
    old?.abort();
    // It lets go of the microphone a moment later.
    setTimeout(start, 150);
  }, [start]);

  return { supported, listening, interim, start, stop, restart, toggle: () => (listening ? stop() : start()) };
}

/** Whose turn it is to read aloud. Another one, or none, and the rest stays unsaid. */
let reading: object | null = null;

export function useTTS() {
  const [speakingId, setSpeakingId] = React.useState<string | null>(null);
  // Same reasoning as `useDictation` above: settled in an effect so the
  // server's "unsupported" render and the client's first render agree.
  const [supported, setSupported] = React.useState(false);
  React.useEffect(() => {
    setSupported("speechSynthesis" in window);
    // The first answer is an empty list, and asking is what fills it.
    window.speechSynthesis?.getVoices();
  }, []);

  const cancel = React.useCallback(() => {
    if (!supported) return;
    reading = null;
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  }, [supported]);

  const speak = React.useCallback(
    (id: string, text: string) => {
      if (!supported || !text.trim()) return;
      window.speechSynthesis.cancel();
      setSpeakingId(id);
      const mine = {};
      reading = mine;
      const over = () => {
        if (reading !== mine) return;
        reading = null;
        setSpeakingId(null);
      };
      void import("@/lib/voice/narrate").then(({ narrateAll }) => {
        const language = indianLanguageOf(text) ?? "en";
        // Sentence by sentence: Chrome falls silent in the middle of a long one.
        const lines = narrateAll(text, language);
        const { voiceUri, rate } = useVoiceStore.getState();
        const next = () => {
          if (reading !== mine) return;
          const line = lines.shift();
          if (line === undefined) return over();
          const how = howToSay(line, window.speechSynthesis.getVoices(), language, voiceUri, navigator.language);
          if (!how) {
            toast(voiceNote(window.speechSynthesis.getVoices(), language) || "This browser cannot read this aloud.");
            return over();
          }
          const u = new SpeechSynthesisUtterance(how.text);
          if (how.voice) u.voice = how.voice as SpeechSynthesisVoice;
          u.lang = how.lang;
          u.rate = clampRate(rate);
          u.onend = next;
          u.onerror = next;
          window.speechSynthesis.speak(u);
        };
        next();
      }, over);
    },
    [supported],
  );

  React.useEffect(() => () => { if (!supported) return; reading = null; window.speechSynthesis.cancel(); }, [supported]);

  const toggle = React.useCallback(
    (id: string, text: string) => (speakingId === id ? cancel() : speak(id, text)),
    [speakingId, cancel, speak],
  );

  // Memoized because this object is passed down to every message bubble; a
  // fresh literal on each render would defeat their React.memo.
  return React.useMemo(
    () => ({ supported, speakingId, speak, cancel, toggle }),
    [supported, speakingId, speak, cancel, toggle],
  );
}
