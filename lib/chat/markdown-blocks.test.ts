import { describe, expect, it } from "vitest";
import { splitMarkdownBlocks } from "./markdown-blocks";

describe("splitMarkdownBlocks", () => {
  it("splits paragraphs and headings at blank lines", () => {
    expect(splitMarkdownBlocks("# Title\n\nFirst para.\n\nSecond para.")).toEqual([
      "# Title",
      "First para.",
      "Second para.",
    ]);
  });

  it("never splits inside a code fence, even across blank lines", () => {
    const text = "Intro.\n\n```py\ndef f():\n\n    return 1\n```\n\nAfter.";
    expect(splitMarkdownBlocks(text)).toEqual([
      "Intro.",
      "```py\ndef f():\n\n    return 1\n```",
      "After.",
    ]);
  });

  it("keeps an unclosed fence (still streaming) as the tail block", () => {
    const blocks = splitMarkdownBlocks("Intro.\n\n```js\nconst a = 1;\n\nconst b");
    expect(blocks).toEqual(["Intro.", "```js\nconst a = 1;\n\nconst b"]);
  });

  it("keeps a loose list together so its numbering survives", () => {
    const text = "Steps:\n\n1. One\n\n2. Two\n\n   more about two\n\n3. Three\n\nDone.";
    const blocks = splitMarkdownBlocks(text);
    expect(blocks[0]).toBe("Steps:");
    expect(blocks).toContain("1. One\n\n2. Two\n\n   more about two\n\n3. Three");
    expect(blocks.at(-1)).toBe("Done.");
  });

  it("keeps tables and quotes whole", () => {
    expect(splitMarkdownBlocks("| a |\n|---|\n| 1 |\n\nText")).toEqual(["| a |\n|---|\n| 1 |", "Text"]);
    expect(splitMarkdownBlocks("> one\n\n> two\n\nText")).toEqual(["> one\n\n> two", "Text"]);
  });

  it("keeps a $$ math block whole", () => {
    expect(splitMarkdownBlocks("Eq:\n\n$$\na = b\n\nc = d\n$$\n\nEnd")).toEqual([
      "Eq:",
      "$$\na = b\n\nc = d\n$$",
      "End",
    ]);
  });

  it("joined back, renders the same text apart from blank-line runs", () => {
    const text = "A\n\n\n\nB\n\n```\nx\n```";
    expect(splitMarkdownBlocks(text).join("\n\n")).toBe("A\n\nB\n\n```\nx\n```");
  });

  it("returns nothing for empty text", () => {
    expect(splitMarkdownBlocks("")).toEqual([]);
    expect(splitMarkdownBlocks("\n\n")).toEqual([]);
  });
});
