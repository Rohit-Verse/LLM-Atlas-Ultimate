import { describe, it, expect } from "vitest";
import {
  MEMORY_CATEGORIES,
  categoryOf,
  classifyMemory,
  composeMemorySummary,
  extractMemory,
  recallMemories,
  asksAboutMemory,
  type MemoryItem,
} from "./memory";

function item(content: string, over: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id: content.slice(0, 8),
    content,
    source: "manual",
    createdAt: Date.now(),
    ...over,
  };
}

describe("extractMemory", () => {
  it("captures an explicit remember instruction", () => {
    expect(extractMemory("Remember that I prefer metric units")).toBe(
      "I prefer metric units",
    );
    expect(extractMemory("note: the deploy target is Oracle")).toBe(
      "the deploy target is Oracle",
    );
  });

  it("stays conservative — an ordinary message is not a memory", () => {
    expect(extractMemory("Can you remember what a monad is?")).toBeNull();
    expect(extractMemory("What is the weather")).toBeNull();
  });

  it("rejects a fact that is too short or too long", () => {
    expect(extractMemory("remember x")).toBeNull();
    expect(extractMemory(`remember ${"a".repeat(600)}`)).toBeNull();
  });
});

describe("asksAboutMemory", () => {
  it.each(["What do you know about me?", "Forget my old address", "Please keep in mind that I am left-handed", "from now on answer in French", "do you remember my dog?"])("sees it in %j", (t) => expect(asksAboutMemory(t)).toBe(true));
  it.each(["How tall is Mount Everest?", "Build me a page about coffee", "Explain memoisation in React"])("does not see it in %j", (t) => expect(asksAboutMemory(t)).toBe(false));
});

describe("recallMemories", () => {
  const filler = (n: number) => Array.from({ length: n }, (_, i) => item(`fact ${i} about the town archive, shelf ${i * 7}, box ${i * 3}`));

  it("sends every fact while there are few", () => {
    expect(recallMemories([item("prefers metric units")], "How tall is Mount Everest?").map((h) => h.content)).toEqual(["prefers metric units"]);
  });

  it("with many, sends what always holds and what is about the same thing", () => {
    const items = [...filler(60), item("the deployment target is Oracle Cloud"), item("prefers metric units", { category: "preference" }), item("is a nurse", { category: "identity" })];
    const hits = recallMemories(items, "where does the deployment go", 4).map((h) => h.content);
    expect(hits).toEqual(expect.arrayContaining(["prefers metric units", "is a nurse", "the deployment target is Oracle Cloud"]));
    expect(hits).toHaveLength(3);
  });

  it("does not let what always holds grow without end", () => {
    const items = Array.from({ length: 200 }, (_, i) => item(`prefers dish ${i} on every ${i % 7}. day of the week`, { category: "preference", createdAt: i }));
    const hits = recallMemories(items, "hello");
    expect(hits.length).toBeLessThan(50);
    expect(hits[0].content).toContain("dish 199");
  });

  it("returns nothing for an empty store", () => {
    expect(recallMemories([], "anything")).toEqual([]);
  });
});

describe("classifyMemory", () => {
  it.each([
    ["prefers metric units", "preference"],
    ["always use concise answers", "preference"],
    ["never use emoji in replies", "preference"],
    ["I am a data engineer at a bank", "identity"],
    ["my name is Sam", "identity"],
    ["the Atlas project deploys to Oracle Cloud", "project"],
    ["migrating the repo to TypeScript", "project"],
    ["the office cat is called Biscuit", "fact"],
  ])("classifies %j as %s", (content, expected) => {
    expect(classifyMemory(content)).toBe(expected);
  });

  it("is case-insensitive", () => {
    expect(classifyMemory("PREFERS METRIC UNITS")).toBe("preference");
  });

  it("only ever returns a declared category", () => {
    const ids = MEMORY_CATEGORIES.map((c) => c.id);
    for (const s of ["anything at all", "I prefer x", "my project", "I am someone"]) {
      expect(ids).toContain(classifyMemory(s));
    }
  });
});

describe("categoryOf", () => {
  // Items stored before P4 have no category field and must keep loading.
  it("defaults a pre-P4 item to fact", () => {
    expect(categoryOf(item("legacy fact"))).toBe("fact");
  });

  it("returns the stored category when present", () => {
    expect(categoryOf(item("x", { category: "preference" }))).toBe("preference");
  });
});

describe("composeMemorySummary", () => {
  it("is empty when nothing is remembered", () => {
    expect(composeMemorySummary([])).toBe("");
  });

  it("groups by category under readable labels", () => {
    const out = composeMemorySummary([
      item("prefers metric units", { category: "preference" }),
      item("is a data engineer", { category: "identity" }),
      item("shipping Atlas in July", { category: "project" }),
    ]);
    expect(out).toContain("Preferences:");
    expect(out).toContain("About you:");
    expect(out).toContain("Projects:");
    expect(out).toContain("- prefers metric units");
  });

  it("orders identity before preferences before projects", () => {
    const out = composeMemorySummary([
      item("shipping Atlas", { category: "project" }),
      item("prefers metric", { category: "preference" }),
      item("is an engineer", { category: "identity" }),
    ]);
    expect(out.indexOf("About you:")).toBeLessThan(out.indexOf("Preferences:"));
    expect(out.indexOf("Preferences:")).toBeLessThan(out.indexOf("Projects:"));
  });

  it("omits categories with no items", () => {
    const out = composeMemorySummary([item("prefers metric", { category: "preference" })]);
    expect(out).not.toContain("Projects:");
  });

  it("folds uncategorised items into Other", () => {
    expect(composeMemorySummary([item("legacy")])).toContain("Other:");
  });
});
