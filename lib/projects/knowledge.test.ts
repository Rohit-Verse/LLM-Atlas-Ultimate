import { describe, expect, it } from "vitest";
import { describeProject, type Knowledge } from "./knowledge";

const project = (over: Partial<Knowledge> = {}): Knowledge => ({ name: "Bakery", instructions: "", notes: [], files: [], ...over });

describe("what a model is told about a project", () => {
  it("is nothing for an empty one", () => {
    expect(describeProject(project(), "Hello")).toEqual({ rules: "", files: "", given: [], toSearch: [] });
  });

  it("gives instructions, notes and small files whole, and nothing to search", () => {
    const d = describeProject(project({ instructions: "Answer in German.", notes: ["Closed on Mondays"], files: [{ name: "menu.md", text: "Rye bread, 4.20" }] }), "What does rye cost?");
    expect(d.rules).toContain("Answer in German.");
    expect(d.rules).toContain("- Closed on Mondays");
    expect(d.files).toContain('<document name="menu.md">\nRye bread, 4.20');
    expect(d.toSearch).toEqual([]);
  });

  it("gives the names and the fitting passage of files that are too long", () => {
    const text = `${"Nothing to see here.\n".repeat(12_000)}The oven is serviced every March.\n`;
    const d = describeProject(project({ files: [{ name: "log.txt", text }] }), "When is the oven serviced?");
    expect(d.files.length).toBeLessThan(20_000);
    expect(d.files).toContain("- log.txt (");
    expect(d.files).toContain("every March");
    expect(d.files).toContain("search_documents");
    expect(d.toSearch.map((f) => f.name)).toEqual(["log.txt"]);
  });

  it("searches sooner for a model that reads little", () => {
    const files = [{ name: "a.txt", text: "Some words. ".repeat(1_500) }];
    expect(describeProject(project({ files }), "x").toSearch).toHaveLength(0);
    expect(describeProject(project({ files }), "x", 8_000).toSearch).toHaveLength(1);
  });

  it("never reads code out whole: it is listed and searched", () => {
    const d = describeProject(project({ code: [{ name: "app.js", text: "function total(prices) {}" }] }), "What does total do?");
    expect(d.files).toContain("- app.js");
    expect(d.files).toContain("function total");
    expect(d.toSearch.map((f) => f.name)).toEqual(["app.js"]);
  });
});
