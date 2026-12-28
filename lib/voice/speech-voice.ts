/**
 * In which language to listen, and with whose voice to speak.
 *
 * Everything here is free and comes with the browser. Tried on 2026-12-29 on
 * Windows: Edge has good voices for nine languages of India, Chrome has one, for
 * Hindi. Phones bring their own. Where the right one is missing there is a way
 * out for most: the scripts of India are laid out alike, so a sentence can be
 * put into Hindi's letters and read by the Hindi voice. It has an accent, and it
 * is understood. Read by an English voice it is silence, or a list of letters.
 */
import { indianLanguageOf, languageBy, languageOfTag, type IndianCode, type LanguageCode } from "@/lib/language";
import { bestVoice, rankVoices, type VoiceLike } from "./voices";

/** The language somebody speaks: what they set, else what they write in, else the browser's. */
export function spokenLanguage(set: string, near = "", browser = "en"): LanguageCode {
  return languageBy(set)?.code ?? indianLanguageOf(near) ?? languageOfTag(browser) ?? "en";
}

/** For the recogniser. English stays the English of the browser. */
export function listenTag(set: string, near: string, nav: { language?: string; userAgent?: string }): string {
  const own = nav.language || "en-US";
  if (!languageBy(set) && !indianLanguageOf(near)) return own;
  const code = spokenLanguage(set, near, own);
  if (code === "en") return /^en\b/i.test(own) ? own : "en-IN";
  // The same language under two names: Edge refuses Google's, and Google lists only its own.
  if (code === "pa" && !/\bEdg/.test(nav.userAgent ?? "")) return "pa-Guru-IN";
  return languageBy(code)!.tag;
}

const speaks = (voices: readonly VoiceLike[], code: string) => voices.filter((v) => (v.lang || "").toLowerCase().split(/[-_]/)[0] === code);

/** Languages Microsoft Edge brings voices for on a computer. */
export const VOICED_IN_EDGE: readonly LanguageCode[] = ["en", "hi", "bn", "mr", "gu", "kn", "ml", "ta", "te", "ur"];

const BLOCK: Partial<Record<IndianCode, number>> = { bn: 0x0980, as: 0x0980, pa: 0x0a00, gu: 0x0a80, or: 0x0b00, ta: 0x0b80, te: 0x0c00, kn: 0x0c80, ml: 0x0d00 };

/** Letters without a twin at the same place in Hindi's block. */
const ODD: Record<string, string> = {
  "ৰ": "र", "ৱ": "व", "ৎ": "त्", "ੰ": "ं", "ੱ": "", "ੲ": "इ", "ੳ": "उ", "ୱ": "व", "ୟ": "य",
  "ൺ": "ण्", "ൻ": "न्", "ർ": "र्", "ൽ": "ल्", "ൾ": "ळ्", "ൿ": "क्",
};
/** Letters Hindi's block has and Hindi does not. */
const NOT_IN_HINDI: Record<string, string> = {
  "\u0929": "न", "\u0931": "र", "\u0934": "ळ", "\u090e": "ए", "\u0912": "ओ", "\u0946": "\u0947", "\u094a": "\u094b", "\u0955": "", "\u0956": "", "\u0957": "\u094c", "\u095f": "य",
};

/** The same sounds in Hindi's letters. */
export function inHindiLetters(text: string, from: IndianCode): string {
  const base = BLOCK[from];
  if (base === undefined) return text;
  return [...text.normalize("NFC")]
    .map((ch) => {
      if (ch in ODD) return ODD[ch];
      const at = ch.codePointAt(0)! - base;
      if (at < 0 || at > 0x7f) return ch;
      const twin = String.fromCodePoint(0x0900 + at);
      return NOT_IN_HINDI[twin] ?? twin;
    })
    .join("")
    // Bengali tells two sounds apart with this dot. In Hindi it stands under no such letter.
    .replace(/\u092f\u093c/g, "\u092f");
}

export type Fit =
  /** A voice of the language itself. */
  | "own"
  /** Hindi's, or Bengali's for Assamese, with an accent. */
  | "near"
  /** Nothing here can say it. */
  | "none";

/** How well this browser can speak a language. An empty list means it has not told yet. */
export function fitOf(voices: readonly VoiceLike[], code: LanguageCode): Fit {
  if (!voices.length || code === "en" || speaks(voices, code).length) return "own";
  if (code === "ur") return "none";
  return speaks(voices, "hi").length || (code === "as" && speaks(voices, "bn").length) ? "near" : "none";
}

export interface Spoken {
  voice: VoiceLike | null;
  /** As the voice needs it. The caption keeps the original. */
  text: string;
  lang: string;
}

/**
 * How to say this, or null when no voice here can. `talking` is the language of
 * the conversation: a sentence of names in Latin letters stays with its voice.
 */
export function howToSay(text: string, voices: readonly VoiceLike[], talking: LanguageCode, preferredUri = "", browser = "en-US"): Spoken | null {
  const written = indianLanguageOf(text);
  // Hindi and Marathi share their letters, and a short sentence may not tell.
  const code = written === "hi" && talking === "mr" ? "mr" : (written ?? talking);
  if (code === "en") {
    const lang = languageOfTag(browser) && !/^en/i.test(browser) ? "en-IN" : browser;
    const voice = bestVoice([...voices], lang, preferredUri);
    return { voice, text, lang: voice?.lang ?? lang };
  }
  const { tag } = languageBy(code)!;
  const pick = (of: string, words: string): Spoken | null => {
    const can = speaks(voices, of);
    const voice = can.find((v) => (v.voiceURI ?? v.name) === preferredUri) ?? rankVoices(can, languageBy(of)!.tag)[0];
    return voice ? { voice, text: words, lang: voice.lang } : null;
  };
  // The browser has not listed its voices yet, or never does. It may still have the right one.
  if (!voices.length) return { voice: null, text, lang: tag };
  return pick(code, text) ?? (code === "as" ? pick("bn", text.replace(/ৰ/g, "র").replace(/ৱ/g, "ও")) : null) ?? (code === "ur" ? null : pick("hi", inHindiLetters(text, code)));
}

/** The voices worth offering for a language, best first. */
export function voicesToPick(voices: readonly VoiceLike[], code: LanguageCode, browser = "en-US"): VoiceLike[] {
  if (code === "en") return rankVoices([...voices], /^en/i.test(browser) || !languageOfTag(browser) ? browser : "en-IN");
  const tag = languageBy(code)!.tag;
  const own = speaks(voices, code);
  return rankVoices(own.length || code === "ur" ? own : speaks(voices, "hi"), tag);
}

/** What to tell somebody whose browser lacks the voice, or nothing when it has it. */
export function voiceNote(voices: readonly VoiceLike[], code: LanguageCode, userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent): string {
  const fit = fitOf(voices, code);
  if (fit === "own") return "";
  const { name } = languageBy(code)!;
  const edge = VOICED_IN_EDGE.includes(code) && !/\bEdg/.test(userAgent) ? ` Microsoft Edge has free ${name} voices.` : "";
  return fit === "near" ? `This browser has no ${name} voice, so one of a related language reads it, with an accent.${edge}` : `This browser has no voice for ${name}, so you read the answer here.${edge}`;
}
