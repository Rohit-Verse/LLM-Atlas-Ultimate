import { describe, expect, it } from "vitest";
import { citationIndex, linkCitations } from "./citation-links";

describe("linkCitations", () => {
  it("links markers that have a source", () => {
    expect(linkCitations("TCP halves its window [1][2].", 2)).toBe(
      "TCP halves its window\u00a0[1](#cite-1)[2](#cite-2).",
    );
    // Not where the space belongs to a list.
    expect(linkCitations("- [1] says so", 1)).toBe("- [1](#cite-1) says so");
  });

  it("leaves numbers without a source, links, reference definitions and code alone", () => {
    expect(linkCitations("See [3].", 2)).toBe("See [3].");
    expect(linkCitations("A [1](https://x.dev) link", 2)).toBe("A [1](https://x.dev) link");
    expect(linkCitations("[1]: https://x.dev", 2)).toBe("[1]: https://x.dev");
    expect(linkCitations("Use `arr[1]` here [1]", 2)).toBe("Use `arr[1]` here\u00a0[1](#cite-1)");
    expect(linkCitations("```py\nx = a[1]\n```\nDone [1]", 1)).toBe("```py\nx = a[1]\n```\nDone\u00a0[1](#cite-1)");
  });

  it("does nothing without sources", () => {
    expect(linkCitations("x [1]", 0)).toBe("x [1]");
  });
});

describe("citationIndex", () => {
  it("reads the number from a citation link only", () => {
    expect(citationIndex("#cite-4")).toBe(4);
    expect(citationIndex("https://example.com")).toBeNull();
    expect(citationIndex("#cite-x")).toBeNull();
  });
});

describe("several numbers in one marker", () => {
  it("become a chip each, when every one of them is a source", () => {
    expect(linkCitations("As shown [1, 3].", 3)).toBe("As shown\u00a0[1](#cite-1)[3](#cite-3).");
    expect(linkCitations("The point [1, 7] lies outside.", 3)).toBe("The point [1, 7] lies outside.");
  });
});
