import type { WireEvent } from "../lib/agent-core/loop";
import { type Asked, expect, expectNoErrors, scriptedModel, test } from "./fixtures";
import heard from "../lib/voice/ears.fixture.json";

const RECORDINGS = heard as unknown as Record<string, Record<string, { text: string; sure: number }>>;

/**
 * Other languages than English, written and spoken. The browser's recogniser and
 * its voices are stand-ins: what is under test is the language they are given,
 * and that an answer in another script is said at all.
 */

const text = (t: string): WireEvent => ({ type: "delta", text: t });

test("a question in Bengali is answered in Bengali, at once, and never shown as stopped", async ({ page, pageErrors }) => {
  const seen: Asked[] = [];
  await scriptedModel(page, function* (a) {
    seen.push(a);
    yield text("ভারতের রাজধানী নয়াদিল্লি।");
  });
  let thinking: unknown;
  page.on("request", (r) => {
    if (r.url().includes("/router/chat")) thinking ??= (r.postDataJSON() as { thinkingTokens?: number }).thinkingTokens;
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __stopped?: boolean };
    new MutationObserver(() => {
      if (document.body?.innerText.includes("This stopped before anything was written")) w.__stopped = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("ভারতের রাজধানী কী?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".prose-atlas").filter({ hasText: "নয়াদিল্লি" })).toBeVisible({ timeout: 30_000 });
  expect(seen[0].all).toContain("Write the whole answer in Bengali");
  expect(thinking).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __stopped?: boolean }).__stopped)).toBeUndefined();
  expectNoErrors(pageErrors);
});

for (const [has, voice, said] of [
  ["a Bengali voice", "bn-IN", "ভারতের রাজধানী নয়াদিল্লি।"],
  ["only a Hindi one", "hi-IN", "भारतेर राजधानी नयादिल्लि।"],
] as const) {
  test(`a spoken question in Bengali is heard and answered aloud where the browser has ${has}`, async ({ page, pageErrors }) => {
    await scriptedModel(page, function* () {
      yield text("ভারতের রাজধানী নয়াদিল্লি।");
    });
    await page.addInitScript((lang) => {
      const w = window as unknown as Record<string, unknown>;
      const log: string[] = (w.__log = []) as string[];
      class Recognition {
        lang = "";
        onresult?: (e: unknown) => void;
        onend?: () => void;
        start() {
          log.push(`listens in ${this.lang}`);
          w.__recogniser = this;
        }
        stop() {
          this.onend?.();
        }
        abort() {
          setTimeout(() => this.onend?.(), 5);
        }
      }
      w.SpeechRecognition = w.webkitSpeechRecognition = Recognition;
      const voices = ["en-US", lang].map((l) => ({ name: `Voice ${l}`, voiceURI: l, lang: l, localService: true, default: false }));
      w.SpeechSynthesisUtterance = class {
        constructor(public text: string) {}
      };
      const synth = {
        getVoices: () => voices,
        speak(u: { text: string; voice?: { lang: string }; onend?: () => void }) {
          log.push(`${u.voice?.lang}: ${u.text}`);
          setTimeout(() => u.onend?.(), 50);
        },
        cancel() {},
        pause() {},
        resume() {},
        addEventListener() {},
        removeEventListener() {},
      };
      Object.defineProperty(window, "speechSynthesis", { value: synth });
      Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => new AudioContext().createMediaStreamDestination().stream } });
      AnalyserNode.prototype.getFloatTimeDomainData = (samples: Float32Array) => samples.forEach((_, i) => (samples[i] = w.__loud ? 0.3 * Math.sin(i / 6) : 0.0001));
    }, voice);
    await page.goto("/chat");
    await page.getByRole("button", { name: "Talk with Atlas" }).click();
    await page.getByRole("combobox", { name: "Spoken language" }).selectOption("bn");
    const log = () => page.evaluate(() => (window as unknown as { __log: string[] }).__log);
    await expect.poll(log).toContain("listens in bn-IN");
    await expect(page.getByText("This browser has no Bengali voice")).toHaveCount(voice === "bn-IN" ? 0 : 1);

    await page.evaluate(() => void ((window as unknown as { __loud: boolean }).__loud = true));
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const w = window as unknown as { __loud: boolean; __recogniser: { onresult: (e: unknown) => void } };
      w.__recogniser.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "ভারতের রাজধানী কী?" }], { isFinal: true })] });
      w.__loud = false;
    });
    await expect.poll(log, { timeout: 20_000 }).toContain(`${voice}: ${said}`);
    expect((await log()).some((l) => l.startsWith("en-US:"))).toBe(false);
    expectNoErrors(pageErrors);
  });
}

test("with no language chosen, Atlas finds out which one is spoken, and changes with it", async ({ page, pageErrors }) => {
  const asked: string[] = [];
  await scriptedModel(page, function* (a) {
    asked.push(a.last);
    yield text(/[\u0980-\u09ff]/.test(a.last) ? "হ্যাঁ, ঠিক।" : "Yes, that is right.");
  });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const log: string[] = (w.__log = []) as string[];
    const listeners = new Set<Recognition>();
    class Recognition {
      static available() {}
      lang = "";
      onresult?: (e: unknown) => void;
      onend?: () => void;
      pieces: unknown[] = [];
      start(track?: MediaStreamTrack) {
        if (!track) log.push("opened the microphone for itself");
        this.pieces = [];
        listeners.add(this);
      }
      stop() {
        listeners.delete(this);
        setTimeout(() => this.onend?.(), 5);
      }
      abort() {
        listeners.delete(this);
      }
    }
    w.SpeechRecognition = w.webkitSpeechRecognition = Recognition;
    w.__listeners = () => [...listeners].map((l) => l.lang);
    w.__hear = (all: Record<string, [string, number]>) => {
      for (const l of listeners) {
        const h = all[l.lang.slice(0, 2)];
        if (!h) continue;
        l.pieces.push(Object.assign([{ transcript: h[0], confidence: h[1] }], { isFinal: true }));
        l.onresult?.({ resultIndex: l.pieces.length - 1, results: l.pieces });
      }
    };
    const voices = ["en-US", "bn-IN"].map((l) => ({ name: `Voice ${l}`, voiceURI: l, lang: l, localService: true, default: false }));
    w.SpeechSynthesisUtterance = class {
      constructor(public text: string) {}
    };
    const synth = {
      getVoices: () => voices,
      speak(u: { text: string; voice?: { lang: string }; onend?: () => void }) {
        log.push(`${u.voice?.lang}: ${u.text}`);
        setTimeout(() => u.onend?.(), 50);
      },
      cancel() {},
      pause() {},
      resume() {},
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth });
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => new AudioContext().createMediaStreamDestination().stream } });
    AnalyserNode.prototype.getFloatTimeDomainData = (samples: Float32Array) => samples.forEach((_, i) => (samples[i] = w.__loud ? 0.3 * Math.sin(i / 6) : 0.0001));
  });
  type Page = { __log: string[]; __loud: boolean; __listeners: () => string[]; __hear: (all: unknown) => void };
  const log = () => page.evaluate(() => (window as unknown as Page).__log);
  /** What Chrome's listeners really wrote for one recording. */
  const say = async (recording: "bn-1" | "en-0") => {
    const all = Object.fromEntries(Object.entries(RECORDINGS[recording]).map(([l, h]) => [l, [h.text, h.sure]]));
    await page.evaluate(() => void ((window as unknown as Page).__loud = true));
    await page.waitForTimeout(600);
    await page.evaluate((h) => {
      const w = window as unknown as Page;
      w.__hear(h);
      w.__loud = false;
    }, all);
  };

  await page.goto("/chat");
  await page.getByRole("button", { name: "Talk with Atlas" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Page).__listeners().length), { timeout: 15_000 }).toBe(10);

  await say("bn-1");
  await expect(page.getByText("Heard in Bengali")).toBeVisible({ timeout: 15_000 });
  await expect.poll(log).toContain("bn-IN: হ্যাঁ, ঠিক।");
  expect(asked.some((a) => a.includes(RECORDINGS["bn-1"].bn.text))).toBe(true);

  await say("en-0");
  await expect(page.getByText("Heard in English")).toBeVisible({ timeout: 15_000 });
  await expect.poll(log).toContain("en-US: Yes, that is right.");
  expect(await log()).not.toContain("opened the microphone for itself");

  // The microphone does not outlive the screen.
  await page.getByRole("button", { name: "End voice conversation" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Page).__listeners().length)).toBe(0);
  expectNoErrors(pageErrors);
});
