/**
 * The languages of India that Atlas talks in, beside English.
 *
 * A text is told apart by its script, which is certain and costs nothing. Two
 * scripts serve two languages each, and there a few everyday words decide.
 *
 * What the browser can hear and say in each is another matter: `lib/voice/speech-voice.ts`.
 */

export type LanguageCode = "en" | "hi" | "bn" | "mr" | "gu" | "pa" | "ta" | "te" | "kn" | "ml" | "or" | "as" | "ur";
export type IndianCode = Exclude<LanguageCode, "en">;

export interface Language {
  code: LanguageCode;
  /** In English. */
  name: string;
  /** In its own script. */
  own: string;
  /** For the browser's recogniser and voices. */
  tag: string;
}

export const LANGUAGES: readonly Language[] = [
  { code: "en", name: "English", own: "English", tag: "en-IN" },
  { code: "hi", name: "Hindi", own: "हिन्दी", tag: "hi-IN" },
  { code: "bn", name: "Bengali", own: "বাংলা", tag: "bn-IN" },
  { code: "mr", name: "Marathi", own: "मराठी", tag: "mr-IN" },
  { code: "te", name: "Telugu", own: "తెలుగు", tag: "te-IN" },
  { code: "ta", name: "Tamil", own: "தமிழ்", tag: "ta-IN" },
  { code: "gu", name: "Gujarati", own: "ગુજરાતી", tag: "gu-IN" },
  { code: "ur", name: "Urdu", own: "اردو", tag: "ur-IN" },
  { code: "kn", name: "Kannada", own: "ಕನ್ನಡ", tag: "kn-IN" },
  { code: "or", name: "Odia", own: "ଓଡ଼ିଆ", tag: "or-IN" },
  { code: "ml", name: "Malayalam", own: "മലയാളം", tag: "ml-IN" },
  { code: "pa", name: "Punjabi", own: "ਪੰਜਾਬੀ", tag: "pa-IN" },
  { code: "as", name: "Assamese", own: "অসমীয়া", tag: "as-IN" },
];

export const INDIAN_CODES = LANGUAGES.map((l) => l.code).filter((c): c is IndianCode => c !== "en");

export const languageBy = (code: string | null | undefined): Language | undefined => LANGUAGES.find((l) => l.code === code);

/** The language of a tag such as "hi-IN", when it is one of these. */
export const languageOfTag = (tag: string | null | undefined): LanguageCode | undefined => languageBy((tag ?? "").toLowerCase().split(/[-_]/)[0])?.code;

const SCRIPTS: readonly [RegExp, IndianCode][] = [
  [/[\u0900-\u0963\u0966-\u097f]/g, "hi"],
  [/[\u0980-\u09ff]/g, "bn"],
  [/[\u0a00-\u0a7f]/g, "pa"],
  [/[\u0a80-\u0aff]/g, "gu"],
  [/[\u0b00-\u0b7f]/g, "or"],
  [/[\u0b80-\u0bff]/g, "ta"],
  [/[\u0c00-\u0c7f]/g, "te"],
  [/[\u0c80-\u0cff]/g, "kn"],
  [/[\u0d00-\u0d7f]/g, "ml"],
  [/[\u0600-\u06ff]/g, "ur"],
];

/** Whole words, since a word boundary means nothing to a pattern outside of Latin letters. */
const wordsOf = (text: string): string[] => text.normalize("NFC").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

const MARATHI = new Set("आहे आहेत नाही काय मला तुम्ही आणि कसे कसा कशी मध्ये होते पाहिजे सांग सांगा माझा माझी माझे का करा".split(" "));
const HINDI = new Set("है हैं नहीं क्या मुझे आप और कैसे में से को था थी बताओ बताइए मेरा मेरी मेरे क्यों करो करें का की के".split(" "));

/** Latin letters that go with it, such as "GPT 5" in a Bengali sentence, are up to this many for each of its own. */
const LATIN_FOR_EACH = 3;

/**
 * The Indian language a text is written in, or undefined for English and all
 * others. Words in Latin letters among it do not count against it: names and
 * terms are written that way in every one of these languages.
 */
export function indianLanguageOf(text: string): IndianCode | undefined {
  let best: IndianCode | undefined;
  let most = 0;
  for (const [script, code] of SCRIPTS) {
    const n = text.match(script)?.length ?? 0;
    if (n > most) [best, most] = [code, n];
  }
  if (!best) return undefined;
  if ((text.match(/[A-Za-z]/g)?.length ?? 0) > most * LATIN_FOR_EACH) return undefined;
  if (best === "hi") {
    const words = wordsOf(text);
    const count = (of: Set<string>) => words.filter((w) => of.has(w)).length;
    return count(MARATHI) > count(HINDI) || /ळ/.test(text) && !count(HINDI) ? "mr" : "hi";
  }
  if (best === "bn") return /[\u09f0\u09f1]/.test(text) ? "as" : "bn";
  // Arabic and Persian share the letters. These are only in Urdu.
  if (best === "ur") return /[ٹڈڑںےھہ]/.test(text) ? "ur" : undefined;
  return best;
}

const NAMED = new RegExp(`\\b(${LANGUAGES.filter((l) => l.code !== "en").map((l) => l.name).join("|")}|Bangla|Oriya)\\b`, "i");

/** The answer will be in one of these languages: the question is, or it names one, as "translate to Tamil" does. */
export const wantsIndian = (text: string): boolean => !!indianLanguageOf(text) || NAMED.test(text);

/**
 * What a model is told when the question is in one of these languages.
 *
 * Small models drift into English after reading English search results, and
 * explain themselves twice, once in each language. Naming the language ends both.
 */
export function answerIn(text: string): string {
  const l = languageBy(indianLanguageOf(text));
  if (!l) return "";
  return `The person writes in ${l.name}. Write the whole answer in ${l.name}, in its own script and in plain everyday words, and only once: no English version beside it. This holds too when what you read for it is in English. Keep code, names, and terms people say in English as they are. Only when they ask for another language, use that one.`;
}
