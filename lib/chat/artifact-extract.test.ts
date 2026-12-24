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

  it("has its name also where the comment on top says what it is for", () => {
    const js = `${lines(20, "go(")}`;
    for (const first of ["/* style.css — shared styles */", "// style.css: shared styles", "/* ===== style.css ===== */", "/**\n * style.css\n * Shared styles\n */", "/* style.css (shared) */"]) {
      expect(filesIn(fence("css", `${first}\n${lines(20)}`)).map((f) => f.path), first).toEqual(["style.css"]);
    }
    expect(filesIn(fence("js", `// script.js — shared logic + booking summary\n${js}`))[0].path).toBe("script.js");
    // Words that only mention a file are not its name.
    expect(filesIn(fence("js", `// see app.js for the rest\n${js}`))).toEqual([]);
  });

  describe("a page of a site that does not say which", () => {
    const menu = (here = "") => ["index", "prices", "booking"].map((p) => `<a href="${p}.html"${p === here ? ' class="active"' : ""}>${p}</a>`).join("\n");
    const site = (title: string, h1: string, here = "") => fence("html", `<!DOCTYPE html>\n<html>\n<head>\n<title>${title}</title>\n</head>\n<body>\n<nav>\n${menu(here)}\n</nav>\n<h1>${h1}</h1>\n${lines(8, "<p>")}\n</body>\n</html>`);
    const paths = (...blocks: string[]) => filesIn(blocks.join("\n\n")).map((f) => f.path);

    it("is the one its title and heading are about", () => {
      const all = [site("Spoke &amp; Chain — Bike repair, prices and booking", "Back on the road"), site("Spoke &amp; Chain — Prices", "Prices"), site("Spoke &amp; Chain — Booking", "Book a repair")];
      expect(paths(...all)).toEqual(["index.html", "prices.html", "booking.html"]);
      // Written later on its own, it does not take the place of the home page.
      expect(paths(all[1])).toEqual(["prices.html"]);
      expect(paths(all[1], all[2], all[2])).toEqual(["prices.html", "booking.html", "booking.html"]);
    });

    it("is the one its menu marks, unless the mark was copied along", () => {
      expect(paths(site("Spoke & Chain", "What it costs", "prices"))).toEqual(["prices.html"]);
      expect(paths(site("Spoke & Chain | Prices", "Our prices", "index"))).toEqual(["prices.html"]);
    });

    it("is the home page when nothing speaks for another", () => {
      expect(paths(site("Spoke & Chain", "Welcome"))).toEqual(["index.html"]);
      expect(paths(site("Spoke & Chain", "Welcome"), site("Spoke & Chain", "Hello"))).toEqual(["index.html", "index-2.html"]);
      expect(paths(site("Home | Spoke & Chain", "We repair", "index"))).toEqual(["index.html"]);
    });

    it("keeps its name while more is written", () => {
      const first = site("Spoke & Chain", "Prices");
      const all = `${first}\n\n${site("Spoke & Chain — Booking", "Booking")}`;
      const names = new Set<string>();
      for (let n = first.length; n <= all.length; n += 40) names.add(filesIn(all.slice(0, n))[0].path);
      expect([...names]).toEqual(["prices.html"]);
    });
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
