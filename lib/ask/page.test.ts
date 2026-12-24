import { describe, expect, it } from "vitest";
import { describePage, ideasFor } from "./page";

const page = { context: null, pathname: "/news/a", title: "New model | LLM Atlas", text: "  A new\n\n\n  model   is out " };

describe("what Ask Atlas knows about a page", () => {
  it("has the title without the site's name, and the text without its gaps", () => {
    const said = describePage(page);
    expect(said).toContain("The page: New model (/news/a)");
    expect(said).toContain("<page>\nA new\nmodel is out\n</page>");
    expect(said).not.toContain("<marked>");
  });

  it("puts what was marked first, and says when the text goes on", () => {
    const said = describePage({ ...page, selected: "is out", text: "word ".repeat(5_000) });
    expect(said.indexOf("<marked>")).toBeLessThan(said.indexOf("<page>"));
    expect(said).toContain("from its beginning");
    expect(said.length).toBeLessThan(5_000);
  });

  it("offers questions about one model on its page, and about the list on the list", () => {
    expect(ideasFor("/models")).toContain("Which is best for coding?");
    expect(ideasFor("/models/claude-opus-5-6")).toContain("What is it bad at?");
    expect(ideasFor("/account")).toContain("What can I do here?");
  });
});
