"use client";

/**
 * One listener for each language, all on the same microphone.
 *
 * They are the browser's own recognisers, so nothing is paid or fetched for
 * them. Chrome on a computer runs all ten at once and has the first words of the
 * right one in under a second. They need a recogniser that can be handed a sound
 * track: given none, each would open the microphone for itself, and on a phone
 * only one can.
 */
import type { Ear, Heard } from "./ears";

interface Result {
  isFinal: boolean;
  0: { transcript: string; confidence?: number };
}
interface Listener {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<Result> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}
type ListenerCtor = new () => Listener;

/** The recogniser, where it can listen to a track. Phones and Safari cannot, and there one listens alone. */
export function trackListener(): ListenerCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, ListenerCtor | undefined>;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  // Came with the same versions as the track, and can be asked for without opening anything.
  return Ctor && "available" in Ctor && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? Ctor : null;
}

/** For what a stopped listener still has to say. */
const LAST_WORDS_MS = 700;
/** Between two starts of one that keeps ending. */
const AGAIN_MS = 250;
/** Reasons for which trying again changes nothing. */
const HOPELESS = new Set(["language-not-supported", "not-allowed", "service-not-allowed"]);

export interface Panel {
  /** What each has heard since the last `clear`. */
  heard(): Partial<Record<Ear, Heard>>;
  /** Have them finish what they are still guessing at. */
  settle(): Promise<void>;
  /** What is finished belongs to the last turn. What is still being guessed is the beginning of the next. */
  clear(): void;
  close(): void;
}

export function openPanel(Ctor: ListenerCtor, track: MediaStreamTrack, tags: readonly (readonly [Ear, string])[], onHeard: () => void): Panel {
  let open = true;

  const seats = tags.map(([code, tag]) => {
    const own = track.clone();
    const rec = new Ctor();
    /** Pieces before this one belong to an earlier turn. */
    let from = 0;
    /** Pieces that are finished. A guess is not counted: Chrome makes several into one, and then counts anew. */
    let done = 0;
    let kept: Heard = { text: "", sure: 0, final: false };
    let now: Heard = kept;
    let guessing = false;
    let ended: (() => void) | null = null;
    let gone = false;

    rec.lang = tag;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      done = Array.from(e.results).filter((r) => r.isFinal).length;
      const pieces = Array.from(e.results).slice(from);
      const finished = pieces.filter((r) => r.isFinal);
      guessing = pieces.length > finished.length;
      now = {
        text: [kept.text, ...pieces.map((r) => r[0].transcript.trim())].filter(Boolean).join(" "),
        sure: Math.max(kept.sure, ...finished.map((r) => r[0].confidence ?? 0)),
        final: kept.final || finished.some((r) => r[0].transcript.trim()),
      };
      onHeard();
    };
    rec.onerror = (e) => {
      if (HOPELESS.has(e.error ?? "")) gone = true;
    };
    const start = () => {
      if (!open || gone) return;
      try {
        rec.start(own);
      } catch {
        /* It is still running. */
      }
    };
    rec.onend = () => {
      // Its count starts anew, and the turn may go on.
      kept = now;
      from = done = 0;
      guessing = false;
      ended?.();
      ended = null;
      if (open && !gone) setTimeout(start, AGAIN_MS);
    };
    start();

    return {
      code,
      heard: () => now,
      settle: () =>
        !guessing || gone
          ? null
          : new Promise<void>((resolve) => {
              ended = resolve;
              rec.stop();
            }),
      clear() {
        from = done;
        kept = now = { text: "", sure: 0, final: false };
        guessing = false;
      },
      close() {
        rec.onresult = rec.onend = rec.onerror = null;
        ended?.();
        rec.abort();
        own.stop();
      },
    };
  });

  return {
    heard: () => Object.fromEntries(seats.map((s) => [s.code, s.heard()])),
    async settle() {
      const last = seats.map((s) => s.settle()).filter((p) => p !== null);
      if (last.length) await Promise.race([Promise.all(last), new Promise((r) => setTimeout(r, LAST_WORDS_MS))]);
    },
    clear: () => seats.forEach((s) => s.clear()),
    close() {
      open = false;
      seats.forEach((s) => s.close());
    },
  };
}
