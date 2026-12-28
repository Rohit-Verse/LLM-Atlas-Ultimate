import { describe, expect, it } from "vitest";
import { aboutModels, detectBuildIntent } from "@/lib/chat/agentic";
import { needsWeb } from "@/lib/chat/needs-web";
import { isQuick } from "@/lib/chat/quick";
import { answerIn, indianLanguageOf, languageOfTag, wantsIndian } from ".";

describe("which language a text is in", () => {
  it.each([
    ["hi", "भारत की राजधानी क्या है?"],
    ["mr", "महाराष्ट्राची राजधानी काय आहे?"],
    ["bn", "ভারতের রাজধানী কী?"],
    ["as", "ভাৰতৰ ৰাজধানী কি?"],
    ["ta", "இந்தியாவின் தலைநகரம் எது?"],
    ["te", "భారతదేశ రాజధాని ఏది?"],
    ["gu", "ભારતની રાજધાની કઈ છે?"],
    ["kn", "ಭಾರತದ ರಾಜಧಾನಿ ಯಾವುದು?"],
    ["ml", "ഇന്ത്യയുടെ തലസ്ഥാനം ഏതാണ്?"],
    ["pa", "ਭਾਰਤ ਦੀ ਰਾਜਧਾਨੀ ਕੀ ਹੈ?"],
    ["or", "ଭାରତର ରାଜଧାନୀ କଣ?"],
    ["ur", "ہندوستان کا دارالحکومت کیا ہے؟"],
    ["bn", "GPT-5 আর Claude Opus এর মধ্যে তফাত কী?"],
  ])("%s: %s", (code, text) => expect(indianLanguageOf(text)).toBe(code));

  it("leaves everything else alone", () => {
    for (const t of ["", "What is the capital of India?", "Quelle est la capitale ?", "ما هي عاصمة الهند", "インドの首都は？", "Translate the word नमस्ते into English and explain where it comes from, please"]) expect(indianLanguageOf(t)).toBeUndefined();
    expect(answerIn("What is the capital of India?")).toBe("");
    expect(languageOfTag("bn-BD")).toBe("bn");
    expect(languageOfTag("de-DE")).toBeUndefined();
  });

  it("knows when the answer will be in one of them", () => {
    expect(wantsIndian("Translate to Tamil: where is the station?")).toBe(true);
    expect(wantsIndian("আকাশ নীল কেন?")).toBe(true);
    expect(wantsIndian("Why is the sky blue?")).toBe(false);
  });

  it("names the language to the model", () => expect(answerIn("ভারতের রাজধানী কী?")).toContain("the whole answer in Bengali"));
});

describe("what a question is about, in other languages", () => {
  it("looks up what changes", () => {
    for (const t of ["आज का मौसम कैसा है?", "আজকের খবর কী?", "இன்றைய செய்தி என்ன?", "ఈ రోజు వార్తలు ఏమిటి?", "ಇವತ್ತಿನ ಸುದ್ದಿ ಏನು?"]) expect(needsWeb(t), t).toBe(true);
    expect(needsWeb("আকাশ নীল কেন?")).toBe(false);
  });
  it("knows when it is about models", () => {
    for (const t of ["सबसे सस्ता मॉडल कौन सा है?", "কোন মডেলের দাম সবচেয়ে কম?", "எந்த மாடல் சிறந்தது?"]) expect(aboutModels(t), t).toBe(true);
    expect(aboutModels("ಆಕಾಶ ಏಕೆ ನೀಲಿ?")).toBe(false);
  });
  it("notices that something is to be made", () => {
    expect(detectBuildIntent({ text: "मेरी बेकरी के लिए एक वेबसाइट बनाओ" }).verdict).toBe("build");
    expect(detectBuildIntent({ text: "আমার জন্য একটা ক্যালকুলেটর বানাও" }).verdict).toBe("build");
    expect(detectBuildIntent({ text: "চা কীভাবে বানাব?" }).verdict).toBe("chat");
  });
});

describe("what is answered without thinking first", () => {
  it("is a plain question, in any language", () => {
    for (const t of ["Why is the sky blue?", "Hello!", "What is 17% of 2,450?", "भारत की राजधानी क्या है?", "আকাশ নীল কেন?"]) expect(isQuick(t), t).toBe(true);
  });
  it("is not what has to be looked up, or is work", () => {
    for (const t of ["", "Which model is the cheapest?", "What is new in AI today?", "सबसे सस्ता मॉडल कौन सा है?", "আজকের খবর কী?", "Prove that there are infinitely many primes", "Debug this function", "x ".repeat(300)]) expect(isQuick(t), t).toBe(false);
  });
  it("goes by what was said before", () => {
    expect(isQuick("And the cheapest?", ["Which models see pictures?"])).toBe(false);
  });
});
