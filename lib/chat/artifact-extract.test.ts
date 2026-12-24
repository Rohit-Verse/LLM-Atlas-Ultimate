import { describe, expect, it } from "vitest";
import { blockKey, filesIn, isExcerpt, replaceFiles, scanFences, titleIn, validFencePath, withoutFiles } from "./artifact-extract";

const PAGE = ["<!DOCTYPE html>", "<html>", "<head><title>Landing</title></head>", "<body>", ...Array.from({ length: 12 }, (_, i) => `<p>${i}</p>`), "</body>", "</html>"].join("\n");
const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``;
const lines = (n: number, of = "line") => Array.from({ length: n }, (_, i) => `${of} ${i}`).join("\n");

describe("scanFences", () => {
  it("reads a closed block with its language", () => {
    const [b] = scanFences("intro\n```html\n<p>hi</p>\n```\nouttro");
    expect(b).toMatchObject({ lang: "html", code: "<p>hi</p>", closed: true });
  });

  // A provider that stops at its output limit leaves the fence open.
  it("reads a block whose closing fence never arrived", () => {
    const [b] = scanFences(`Here is the page:\n\`\`\`html\n${PAGE}`);
    expect(b.closed).toBe(false);
    expect(b.code).toContain("<p>11</p>");
  });

  it("reads CRLF fences", () => {
    const [b] = scanFences("```html\r\n<p>hi</p>\r\n```\r\n");
    expect(b.lang).toBe("html");
    expect(b.code).toContain("<p>hi</p>");
  });

  it("does not close a four-backtick block on a three-backtick line", () => {
    const blocks = scanFences("````md\n```js\nx\n```\n````");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].code).toBe("```js\nx\n```");
  });

  it("reports offsets that bound the whole block including both fences", () => {
    const src = "before\n```js\nx\n```\nafter";
    const [b] = scanFences(src);
    expect(src.slice(b.start, b.end)).toBe("```js\nx\n```");
  });

  it("returns nothing for prose without fences", () => {
    expect(scanFences("just words, and a ` backtick")).toEqual([]);
  });
});

describe("what counts as a file", () => {
  it("is anything that was given a name, also what cannot be shown by itself", () => {
    const files = filesIn(['```html path="index.html"', "<h1>Hi</h1>", "```", '```css path="styles.css"', "body { margin: 0 }", "```", '```js path="app.js"', "start()", "```"].join("\n"));
    expect(files.map((f) => [f.path, f.type])).toEqual([
      ["index.html", "html"],
      ["styles.css", "code"],
      ["app.js", "code"],
    ]);
  });

  it("is a whole page or component, whatever it stands in", () => {
    expect(filesIn(fence("html", PAGE))[0]).toMatchObject({ path: "index.html", type: "html" });
    expect(filesIn(fence("", PAGE))[0]).toMatchObject({ path: "index.html", type: "html" });
    expect(filesIn(fence("tsx", `${lines(14, "// ")}\nexport default function App() {}`))[0]).toMatchObject({ path: "App.tsx", type: "react" });
    expect(filesIn(fence("", '<svg viewBox="0 0 1 1"></svg>'))[0]).toMatchObject({ path: "image.svg", type: "svg" });
  });

  it("is not a few lines that explain something", () => {
    for (const block of [fence("html", '<div class="center"></div>'), fence("css", "body{}"), fence("", "npm install"), fence("tsx", "export default function App() {}"), fence("py", lines(60)), fence("markdown", "# T\n\nshort")]) {
      expect(filesIn(`Like this:\n\n${block}`), block).toEqual([]);
    }
  });

  it("is not what is drawn in the answer itself", () => {
    expect(filesIn(fence("chart", '{"type":"bar"}'))).toEqual([]);
    expect(filesIn(fence("visual", "<svg viewBox='0 0 1 1'></svg>"))).toEqual([]);
    expect(filesIn(fence("mermaid", "graph TD;A-->B;"))).toEqual([]);
  });

  it("is a report or slides, by what the block says it is", () => {
    for (const lang of ["document", "doc", "report", "sheet", "research"]) {
      expect(filesIn(fence(lang, "# Q3 findings\n\nBody."))[0], lang).toMatchObject({ path: "document.md", type: "document", title: "Q3 findings" });
    }
    expect(filesIn(fence("slides", "# Cover\n\n---\n\n# Two"))[0]).toMatchObject({ path: "presentation.slides.md", type: "slides", title: "Cover" });
  });

  it("keeps a report readable when it was called something it is not", () => {
    expect(filesIn('```report path="q3.docx"\n# Q3\n```')[0]).toMatchObject({ path: "q3.md", type: "document" });
    expect(filesIn('```slides path="deck.pptx"\n# Q3\n```')[0]).toMatchObject({ path: "deck.slides.md", type: "slides" });
  });

  it("is not there before its first line, and says when its end is missing", () => {
    expect(filesIn("```html\n")).toEqual([]);
    expect(filesIn(`\`\`\`html\n${PAGE}`)[0].complete).toBe(false);
    expect(filesIn(fence("html", PAGE))[0].complete).toBe(true);
  });

  it("is called what the model called it, what it calls itself, or by its name", () => {
    expect(filesIn('```html path="a.html" title="Pricing"\n<title>Other</title>\n```')[0].title).toBe("Pricing");
    expect(filesIn(fence("html", PAGE))[0].title).toBe("Landing");
    expect(filesIn('```html path="pricing.html"\n<p>x</p>\n```')[0].title).toBe("pricing.html");
  });

  it("is looked for once", () => {
    const src = fence("html", PAGE);
    expect(filesIn(src)).toBe(filesIn(src));
  });
});

describe("titleIn", () => {
  it("reads the title, the heading or the name of a component", () => {
    expect(titleIn("index.html", "<title>Tips &amp; tricks</title><h1>No</h1>")).toBe("Tips & tricks");
    expect(titleIn("index.html", '<h1 class="big">Tip calculator</h1>')).toBe("Tip calculator");
    expect(titleIn("App.jsx", "export default function TipCalculator() {}")).toBe("Tip Calculator");
    expect(titleIn("notes.md", "# Notes\n\nText")).toBe("Notes");
  });

  it("does not invent one", () => {
    expect(titleIn("index.html", "<p>Hi</p>")).toBeUndefined();
    expect(titleIn("App.jsx", "<h1>{title}</h1>")).toBeUndefined();
    expect(titleIn("app.js", "// <title>Not a page</title>")).toBeUndefined();
  });
});

describe("the text around the files", () => {
  const msg = ["Built the page.", '```html path="index.html"', "<h1>Hi</h1>", "```", "And the styles.", '```css path="styles.css"', "body { margin: 0 }", "```", "You call it like this:", "```bash", "npm run dev", "```"].join("\n");

  it("stays, with the examples in it", () => {
    const out = withoutFiles(msg);
    expect(out).toContain("Built the page.\n\nAnd the styles.\n\nYou call it like this:");
    expect(out).toContain("npm run dev");
    expect(out).not.toContain("<h1>Hi</h1>");
    expect(out).not.toContain("margin: 0");
  });

  it("ends where a file begins that never ended", () => {
    expect(withoutFiles(`Building it now.\n\n\`\`\`html\n${PAGE}`)).toBe("Building it now.");
  });

  it("is left alone when there are none", () => {
    expect(withoutFiles("no code here")).toBe("no code here");
  });

  it("can hold something else in the place of one", () => {
    expect(replaceFiles(msg, (f) => (f.path === "styles.css" ? "(the styles)" : null))).toBe(msg.replace(/```css[\s\S]*?```/, "(the styles)"));
  });
});

describe("validFencePath", () => {
  it("accepts an ordinary relative path", () => {
    expect(validFencePath("src/App.jsx")).toBe("src/App.jsx");
  });

  it.each(["../x.js", "/abs.js", "C:/x.js", "a\\b.js", "plain", "", "a/../b.js", "./x.js"])("refuses %s", (bad) => {
    expect(validFencePath(bad)).toBeUndefined();
  });
});

describe("a part of a file shown under its name", () => {
  const css = Array.from({ length: 60 }, (_, i) => `.rule-${i} { margin: ${i}px; }`).join("\n");
  const page = `<!DOCTYPE html>\n<html>\n${"<p>line</p>\n".repeat(30)}</html>`;

  it("is told from the file", () => {
    expect(isExcerpt(".rule-3 { margin: 0; }", css)).toBe(true);
    expect(isExcerpt("<button>Go</button>", page)).toBe(true);
    expect(isExcerpt(`<!DOCTYPE html>\n<html>\n<!-- the rest stays the same -->\n<p>new</p>\n</html>`, page)).toBe(true);
    expect(isExcerpt("// ... existing code\nfoo();", css)).toBe(true);
  });

  it("is not a file that became shorter or longer, or a small one", () => {
    expect(isExcerpt(css.split("\n").slice(0, 30).join("\n"), css)).toBe(false);
    expect(isExcerpt("<!DOCTYPE html>\n<html><p>Simple now.</p></html>", page)).toBe(false);
    expect(isExcerpt(`${css}\n/* existing */`, css)).toBe(false);
    expect(isExcerpt("a{}", "a{}\nb{}")).toBe(false);
  });

  it("stays in the text of the reply that remembers it", () => {
    const text = 'Change this:\n\n```css path="a.css"\n.x{}\n```\n\nThat is all.';
    expect(withoutFiles(text)).toBe("Change this:\n\nThat is all.");
    expect(withoutFiles(text, [blockKey({ path: "a.css", code: ".x{}" })])).toBe(text);
  });
});
