import { describe, expect, it } from "vitest";
import { INDIAN_CODES, LANGUAGES, indianLanguageOf } from "@/lib/language";
import { confirmQuestion, parseConfirm } from "./confirm";
import { promisesMore } from "./endpoint";
import { languageAsked } from "./language-asked";
import { finishNarration, initNarration, isSpeakable, narrate, narrateAll } from "./narrate";
import { phrasesIn, steers } from "./phrases";
import { fitOf, howToSay, inHindiLetters, listenTag, spokenLanguage, voiceNote, voicesToPick } from "./speech-voice";
import type { VoiceLike } from "./voices";

const v = (name: string, lang: string): VoiceLike => ({ name, lang, localService: false, voiceURI: name });
const CHROME = [v("Microsoft Zira", "en-US"), v("Google US English", "en-US"), v("Google हिन्दी", "hi-IN")];
const EDGE = [...["hi", "bn", "ta", "te", "mr"].map((l) => v(`Microsoft ${l} Online (Natural)`, `${l}-IN`)), v("Microsoft Aria Online (Natural)", "en-US"), v("Microsoft bd Online (Natural)", "bn-BD")];

describe("the words Atlas says and hears", () => {
  it.each(INDIAN_CODES)("%s: are written in their own script", (code) => {
    const p = phrasesIn(code)!;
    const script = (c: string | undefined) => (c === "mr" ? "hi" : c === "as" ? "bn" : c);
    for (const line of [...p.wait, p.goAhead, p.sureYes, p.left, p.fresh, p.bye, p.nothingYet, p.sample, ...Object.values(p.onScreen)]) {
      // Arabic letters alone do not tell Urdu, so a short line may stay open.
      const got = script(indianLanguageOf(line));
      if (code === "ur") expect([undefined, "ur"], line).toContain(got);
      else expect(got, line).toBe(script(code));
      expect(line).not.toContain("—");
    }
  });

  it.each(INDIAN_CODES)("%s: a yes is a yes, and a no in it makes it a no", (code) => {
    const p = phrasesIn(code)!;
    for (const y of p.yes) expect(parseConfirm(y, code), y).toBe("yes");
    for (const n of p.no) {
      expect(parseConfirm(n, code), n).toBe("no");
      expect(parseConfirm(`${p.yes[0]} ${n}`, code), n).toBe("no");
    }
    expect(parseConfirm(p.sample, code)).toBe("unclear");
    expect(confirmQuestion("save a prompt", code)).toBe(`Save a prompt. ${p.goAhead}`);
  });

  it("steers only when nothing else is said", () => {
    expect(steers("थांबा!", "mr")).toEqual({ kind: "playback", op: "stop" });
    expect(steers("আবার বলুন।", "bn")).toEqual({ kind: "playback", op: "repeat" });
    expect(steers("থামো শব্দের মানে কী?", "bn")).toBeNull();
    expect(steers("stop", "en")).toBeNull();
  });

  it("waits for whoever stops in the middle", () => {
    expect(promisesMore("मुझे चाय पसंद है लेकिन")).toBe(true);
    expect(promisesMore("আমি যাব কিন্তু")).toBe(true);
    expect(promisesMore("मुझे चाय पसंद है")).toBe(false);
    expect(promisesMore("मुझे चाय पसंद है और।")).toBe(false);
  });

  it("changes the language when asked to", () => {
    expect(languageAsked("Speak in Hindi, please.")).toBe("hi");
    expect(languageAsked("Can you talk to me in Bengali?")).toBe("bn");
    expect(languageAsked("अंग्रेज़ी में बात करो")).toBe("en");
    expect(languageAsked("How do I speak in Hindi at work")).toBeNull();
    expect(languageAsked("অনুবাদ করো ইংরেজিতে এই পুরো বাক্যটা আর বলো কেন")).toBeNull();
  });
});

describe("an answer in another script, spoken", () => {
  it("is something to say, sentence by sentence", () => {
    expect(isSpeakable("नमस्ते")).toBe(true);
    expect(isSpeakable("। …")).toBe(false);
    expect(narrateAll("আকাশ নীল দেখায় কারণ আলো ছড়িয়ে পড়ে। সূর্যাস্তের সময় আকাশ লাল হয়ে যায়।")).toHaveLength(2);
  });
  it("comes out the same however it arrives", () => {
    const text = "भारत की राजधानी नई दिल्ली है। यह लाल किले और इंडिया गेट के लिए मशहूर है। वहाँ संसद भी है।";
    let s = initNarration("hi");
    const out: string[] = [];
    for (const ch of text) {
      const r = narrate(s, ch);
      s = r.state;
      out.push(...r.utterances);
    }
    expect([...out, ...finishNarration(s).utterances]).toEqual(narrateAll(text, "hi"));
  });
  it("names what is on the screen in the same language", () => {
    expect(narrateAll("```js\nlet a = 1\n```", "bn")).toEqual([phrasesIn("bn")!.onScreen.code]);
  });
});

describe("the voice for it", () => {
  it("is one of the language, never an English one", () => {
    expect(howToSay("আকাশ নীল।", EDGE, "bn")?.voice?.lang).toBe("bn-IN");
    // Even when an English voice was picked before.
    expect(howToSay("আকাশ নীল।", EDGE, "bn", "Microsoft Aria Online (Natural)")?.voice?.lang).toBe("bn-IN");
    expect(howToSay("GPT-5", EDGE, "bn")?.voice?.lang).toBe("bn-IN");
    expect(howToSay("The sky is blue.", EDGE, "en")?.voice?.lang).toBe("en-US");
    expect(howToSay("ठीक आहे", EDGE, "mr")?.voice?.lang).toBe("mr-IN");
  });
  it("is Hindi's where the browser has only that", () => {
    const how = howToSay("ভারত।", CHROME, "bn")!;
    expect(how).toMatchObject({ text: "भारत।", lang: "hi-IN" });
    expect(fitOf(CHROME, "bn")).toBe("near");
    expect(voiceNote(CHROME, "bn")).toMatch(/Microsoft Edge has free Bengali voices/);
    expect(voicesToPick(CHROME, "ta").map((x) => x.lang)).toEqual(["hi-IN"]);
  });
  it("is none at all rather than the wrong one", () => {
    expect(howToSay("آپ کیسے ہیں؟", CHROME, "ur")).toBeNull();
    expect(howToSay("ভারত", CHROME.slice(0, 2), "bn")).toBeNull();
    expect(voiceNote(CHROME, "ur")).toMatch(/you read the answer here/);
    expect(voiceNote(EDGE, "bn")).toBe("");
    expect(voiceNote([CHROME[0]], "bn", "Chrome/140 Edg/140")).toBe("This browser has no voice for Bengali, so you read the answer here.");
  });
  it("is left to the browser while it has not listed any", () => expect(howToSay("ভারত", [], "bn")).toEqual({ voice: null, text: "ভারত", lang: "bn-IN" }));

  it("writes the sounds in Hindi's letters", () => {
    expect(inHindiLetters("తెలుగు", "te")).toBe("तेलुगु");
    expect(inHindiLetters("ಕನ್ನಡ", "kn")).toBe("कन्नड");
    expect(inHindiLetters("হয়", "bn")).toBe("हय");
    expect(inHindiLetters("ગુજરાત", "gu")).toBe("गुजरात");
    expect(inHindiLetters("தமிழ்", "ta")).toBe("तमिळ्");
    expect(inHindiLetters("അവൻ GPT 5", "ml")).toBe("अवन् GPT 5");
  });
  it("listens in the language that was set, or that is written in", () => {
    const nav = { language: "en-US", userAgent: "Chrome/140" };
    expect(listenTag("", "", nav)).toBe("en-US");
    expect(listenTag("", "ভারত", nav)).toBe("bn-IN");
    expect(listenTag("en", "ভারত", nav)).toBe("en-US");
    expect(listenTag("en", "", { language: "hi-IN" })).toBe("en-IN");
    expect(listenTag("pa", "", nav)).toBe("pa-Guru-IN");
    expect(listenTag("pa", "", { ...nav, userAgent: "Chrome/140 Edg/140" })).toBe("pa-IN");
    expect(spokenLanguage("", "", "hi-IN")).toBe("hi");
    for (const l of LANGUAGES.filter((x) => x.code !== "en" && x.code !== "pa")) expect(listenTag(l.code, "", nav)).toBe(l.tag);
  });
});
