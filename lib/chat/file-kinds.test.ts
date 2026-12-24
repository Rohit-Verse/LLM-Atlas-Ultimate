import { describe, expect, it } from "vitest";
import { defaultPath, entryPathOf, fileKind, isShown } from "./file-kinds";

describe("fileKind", () => {
  it.each([
    ["index.html", "html", "html"],
    ["PAGE.HTM", "html", "html"],
    ["logo.svg", "svg", "svg"],
    ["flow.mmd", "mermaid", "mermaid"],
    ["src/App.jsx", "react", "jsx"],
    ["src/App.tsx", "react", "tsx"],
    ["notes.md", "document", "markdown"],
    ["talk.slides.md", "slides", "markdown"],
    ["talk.deck.markdown", "slides", "markdown"],
    ["styles.css", "code", "css"],
    ["Makefile", "code", "text"],
  ])("reads %s as %s, %s", (path, kind, lang) => {
    expect(fileKind(path)).toEqual({ kind, lang });
  });

  it("knows its own default names", () => {
    for (const [kind, lang] of [["html", "html"], ["react", "tsx"], ["react", "jsx"], ["svg", "svg"], ["mermaid", "mermaid"], ["slides", "markdown"], ["document", "markdown"], ["code", "py"]] as const) {
      expect(fileKind(defaultPath(kind, lang)), kind).toEqual({ kind, lang });
    }
    expect(defaultPath("code", "not a language")).toBe("snippet.txt");
  });

  it("shows everything but plain code", () => {
    expect(["index.html", "App.tsx", "notes.md", "flow.mmd"].every(isShown)).toBe(true);
    expect(isShown("styles.css")).toBe(false);
  });
});

describe("entryPathOf", () => {
  it("is what the others belong to, not what comes first", () => {
    expect(entryPathOf(["app.css", "index.html", "util.js"])).toBe("index.html");
    expect(entryPathOf(["styles.css", "Nav.jsx", "src/App.jsx"])).toBe("src/App.jsx");
    expect(entryPathOf(["about.html", "pages/index.html", "index.html"])).toBe("index.html");
    expect(entryPathOf(["a.css", "report.md"])).toBe("report.md");
    expect(entryPathOf(["a.css", "b.js"])).toBe("a.css");
    expect(entryPathOf([])).toBeNull();
  });
});
