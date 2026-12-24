/** One request as it happens: who was asked, who stayed silent, who answered. Pure. */

export interface TraceLine {
  model: string;
  state: "asking" | "quiet" | "failed" | "answered";
  /** When it was asked, and when it gave up or wrote its first word, in ms from the start. Thinking is no word yet. */
  from: number;
  to?: number;
}

export interface Trace {
  lines: TraceLine[];
  /** Whose words these are, once that is known. */
  who: string;
  text: string;
  error?: string;
  tokens?: number;
  /** Set when it is over. */
  totalMs?: number;
}

export interface TraceEvent {
  type: string;
  model?: string;
  because?: string;
  text?: string;
  message?: string;
  completionTokens?: number;
}

export const beginTrace = (model: string): Trace => ({ lines: [{ model, state: "asking", from: 0 }], who: model, text: "" });

/** Whoever is still waited for ends like this. */
const end = (t: Trace, state: TraceLine["state"], ms: number, only?: string): TraceLine[] =>
  t.lines.map((l) => (l.state === "asking" && (!only || l.model === only) ? { ...l, state, to: ms } : l));

/** The trace after one more event, `ms` after the start. */
export function trace(t: Trace, ev: TraceEvent, ms: number): Trace {
  switch (ev.type) {
    case "asking":
      return ev.model ? { ...t, lines: [...end(t, ev.because === "failed" ? "failed" : "quiet", ms), { model: ev.model, state: "asking", from: ms }] } : t;
    case "meta": {
      const who = ev.model;
      if (!who) return t;
      // "Best free model" gets its name now. One that was thought silent may still be the first to speak.
      const known = t.lines.some((l) => l.model === who);
      return { ...t, who, lines: known ? t.lines : t.lines.map((l, i) => (i === t.lines.length - 1 ? { ...l, model: who } : l)) };
    }
    case "reasoning":
    case "delta": {
      const text = ev.type === "delta" ? t.text + (ev.text ?? "") : t.text;
      const wrote = ev.type === "delta" ? ms : undefined;
      const its = t.lines.find((l) => l.state === "answered");
      if (its && (its.to !== undefined || !wrote)) return { ...t, text };
      const lines = t.lines.map((l): TraceLine => (l.model === t.who ? { ...l, state: "answered", to: wrote } : l));
      return { ...t, text, lines: end({ ...t, lines }, "quiet", ms) };
    }
    case "usage":
      return { ...t, tokens: ev.completionTokens };
    case "error":
      return { ...t, error: ev.message ?? "Nobody answered.", lines: end(t, "failed", ms), totalMs: ms };
    case "done":
      return { ...t, lines: end(t, "quiet", ms), totalMs: ms };
    default:
      return t;
  }
}
