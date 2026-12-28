import { LANGUAGES, type LanguageCode } from "@/lib/language";

const NAMES = LANGUAGES.map((l) => l.name.toLowerCase()).join("|");
const IN_ENGLISH = new RegExp(`^(?:(?:hey|please|can you|could you|let'?s|now) )*(?:speak|talk|reply|answer|switch|change)(?: with me| to me)?(?: in| to)? (${NAMES})(?: please| now)?$`, "i");

/** English, as it is called in the other languages, and a word for speaking. */
const ENGLISH =
  /अंग्रेज़ी|अंग्रेजी|इंग्लिश|इंग्रजी|ইংরেজি|ইংলিশ|ইংৰাজী|અંગ્રેજી|ઇંગ્લિશ|ਅੰਗਰੇਜ਼ੀ|ਇੰਗਲਿਸ਼|ஆங்கில|இங்கிலீஷ்|ఇంగ్లీష్|ఇంగ్లీషు|ಇಂಗ್ಲಿಷ್|ಇಂಗ್ಲೀಷ್|ഇംഗ്ലീഷ|ଇଂରାଜୀ|انگریزی|انگلش|\benglish\b/iu;
const SPEAK = /बात|बोल|বল|কথা|কওক|વાત|બોલ|ਗੱਲ|ਬੋਲ|பேசு|பேச|మాట్లాడ|ಮಾತನಾಡ|ಮಾತಾಡ|സംസാരി|କଥା|କୁହ|بات|بول/u;

/** "Speak in Hindi", and the way back. Only as the whole utterance: "how do I speak Hindi" is a question. */
export function languageAsked(said: string): LanguageCode | null {
  const text = said.normalize("NFC").replace(/[.,!?।۔]+/g, " ").replace(/\s+/g, " ").trim();
  const name = IN_ENGLISH.exec(text)?.[1]?.toLowerCase();
  if (name) return LANGUAGES.find((l) => l.name.toLowerCase() === name)?.code ?? null;
  return text.split(" ").length <= 5 && ENGLISH.test(text) && SPEAK.test(text) ? "en" : null;
}
