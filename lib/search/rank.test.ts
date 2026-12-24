import { describe, expect, it } from "vitest";
import { best, score } from "./rank";

const f = (title: string, also?: string) => ({ id: title, title, also });

describe("the order of what is found", () => {
  it("puts the name itself first, then its start, then a word of it, then the middle of one", () => {
    const items = [f("Something else"), f("Models to compare"), f("Compare prices"), f("Compare")];
    expect(best("compare", items, 9).map((x) => x.title)).toEqual(["Compare", "Compare prices", "Models to compare"]);
  });

  it("wants every word, in any order, and looks at the maker too", () => {
    expect(score("claude opus", f("Opus 5.6", "Claude Anthropic"))).toBeGreaterThan(0);
    expect(score("claude haiku", f("Opus 5.6", "Claude Anthropic"))).toBe(0);
  });

  it("finds nothing for nothing, and stops at the number asked for", () => {
    expect(best("  ", [f("a")], 5)).toEqual([]);
    expect(best("a", [f("a1"), f("a2"), f("a3")], 2).map((x) => x.id)).toEqual(["a1", "a2"]);
  });
});
