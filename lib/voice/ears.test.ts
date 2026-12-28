import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import heard from "./ears.fixture.json";
import { EARS, openEars, whichLanguage, type Heard } from "./ears";

const ears = openEars(JSON.parse(readFileSync("public/voice/ears.json", "utf8")));

/** What Chrome's ten recognisers wrote for real recordings (Google FLEURS, CC BY 4.0). */
const RECORDINGS = Object.entries(heard as unknown as Record<string, Partial<Record<string, Heard>>>);

describe("telling the language from what several listeners wrote", () => {
  it.each(RECORDINGS)("%s", (name, all) => {
    expect(whichLanguage(ears, all)[0].code).toBe(name.slice(0, 2));
  });

  it("gives chances that make one whole", () => {
    const g = whichLanguage(ears, RECORDINGS[0][1]);
    expect(g.reduce((a, x) => a + x.chance, 0)).toBeCloseTo(1);
    expect(g.every((x) => EARS.includes(x.code))).toBe(true);
  });

  it("says nothing when nobody wrote a word", () => {
    expect(whichLanguage(ears, {})).toEqual([]);
    expect(whichLanguage(ears, { hi: { text: " ", sure: 0, final: false } })).toEqual([]);
  });

  it("leans to the language of the last turn when the sound does not tell", () => {
    const short = { en: { text: "ok", sure: 0.8, final: true }, hi: { text: "ओके", sure: 0.8, final: true } };
    const chance = (likely: Record<string, number>, code: string) => whichLanguage(ears, short, likely).find((g) => g.code === code)!.chance;
    expect(chance({ hi: 1.5 }, "hi")).toBeGreaterThan(chance({}, "hi"));
    expect(chance({ en: 1.5 }, "en")).toBeGreaterThan(chance({}, "en"));
  });
});
