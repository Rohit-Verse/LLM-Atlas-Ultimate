// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openPanel, trackListener } from "./panel";

type Piece = { isFinal: boolean; 0: { transcript: string; confidence: number } };
const piece = (transcript: string, isFinal = true, confidence = 0.9): Piece => ({ isFinal, 0: { transcript, confidence } });

let all: Fake[] = [];
class Fake {
  static available() {}
  lang = "";
  onresult: ((e: { results: Piece[] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  starts = 0;
  track?: unknown;
  constructor() {
    all.push(this);
  }
  start(track?: unknown) {
    this.starts++;
    this.track = track;
  }
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
}
const stop = vi.fn();
const track = { clone: () => ({ stop }) } as unknown as MediaStreamTrack;
const open = (onHeard = () => {}) => openPanel(Fake as never, track, [["en", "en-IN"], ["hi", "hi-IN"]], onHeard);

beforeEach(() => {
  all = [];
  stop.mockClear();
  vi.useFakeTimers();
});

describe("a listener for each language", () => {
  it("gives each the microphone's sound and its language", () => {
    open();
    expect(all.map((r) => r.lang)).toEqual(["en-IN", "hi-IN"]);
    expect(all.every((r) => r.starts === 1 && r.track)).toBe(true);
  });

  it("keeps what each heard, and forgets what is finished when the turn is over", () => {
    const panel = open();
    all[1].onresult!({ results: [piece("नमस्ते"), piece("आप", false, 0)] });
    expect(panel.heard().hi).toEqual({ text: "नमस्ते आप", sure: 0.9, final: true });
    panel.clear();
    expect(panel.heard().hi?.text).toBe("");
    // Chrome makes one piece of several guesses. None of its words are lost.
    all[1].onresult!({ results: [piece("नमस्ते"), piece("आप", false, 0), piece("कैसे", false, 0)] });
    all[1].onresult!({ results: [piece("नमस्ते"), piece("आप कैसे हैं")] });
    expect(panel.heard().hi?.text).toBe("आप कैसे हैं");
  });

  it("goes on after a listener ended by itself in the middle of a turn", () => {
    const panel = open();
    all[0].onresult!({ results: [piece("what is")] });
    all[0].onend!();
    vi.advanceTimersByTime(300);
    expect(all[0].starts).toBe(2);
    all[0].onresult!({ results: [piece("the time")] });
    expect(panel.heard().en?.text).toBe("what is the time");
  });

  it("does not start one again that has no such language", () => {
    open();
    all[0].onerror!({ error: "language-not-supported" });
    all[0].onend!();
    vi.advanceTimersByTime(1_000);
    expect(all[0].starts).toBe(1);
  });

  it("waits only for those that are still guessing", async () => {
    const panel = open();
    all[0].onresult!({ results: [piece("done")] });
    all[1].onresult!({ results: [piece("अभी", false, 0)] });
    await panel.settle();
    expect(all[0].stop).not.toHaveBeenCalled();
    expect(all[1].stop).toHaveBeenCalled();
  });

  it("lets go of everything", () => {
    open().close();
    expect(all.every((r) => r.abort.mock.calls.length === 1 && r.onend === null)).toBe(true);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it("is only for browsers that can listen to a track", () => {
    vi.stubGlobal("SpeechRecognition", Fake);
    expect(trackListener()).toBe(Fake);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 16) Chrome/159 Mobile" });
    expect(trackListener()).toBeNull();
    vi.unstubAllGlobals();
    vi.stubGlobal("SpeechRecognition", class {});
    expect(trackListener()).toBeNull();
    vi.unstubAllGlobals();
  });
});
