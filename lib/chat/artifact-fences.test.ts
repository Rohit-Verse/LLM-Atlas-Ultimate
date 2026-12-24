import { describe, it, expect } from "vitest";
import { filesIn, parseFenceInfo, scanFences, shownIn, withoutFiles } from "./artifact-extract";

/**
 * Fence info-string attributes.
 *
 * The info string is a free-text field that already carries other conventions —
 * Shiki's line highlighting, twoslash markers, tool-specific titles — so the
 * risk here is not failing to parse a path but inventing one. Most of these
 * cases are about what must NOT become a file.
 */

describe("parseFenceInfo", () => {
  it("reads a quoted path", () => {
    expect(parseFenceInfo('path="index.html"')).toEqual({ path: "index.html" });
    expect(parseFenceInfo("path='src/App.jsx'")).toEqual({ path: "src/App.jsx" });
  });

  it("reads an unquoted path, which is how models usually write it", () => {
    expect(parseFenceInfo("path=styles.css")).toEqual({ path: "styles.css" });
  });

  it("reads a title alongside", () => {
    expect(parseFenceInfo('path="a.html" title="Landing page"')).toEqual({
      path: "a.html",
      titleAttr: "Landing page",
    });
  });

  it("ignores an empty info string", () => {
    expect(parseFenceInfo("")).toEqual({});
  });

  // The conventions already in the wild must pass through untouched.
  it.each([
    "{1,3-4}",
    "twoslash",
    "showLineNumbers",
    "{1,3-4} showLineNumbers",
    "copy",
  ])("ignores the unrelated info string %j", (info) => {
    expect(parseFenceInfo(info)).toEqual({});
  });

  // Traversal is rejected here as well as at the filesystem boundary.
  it.each([
    'path="/etc/passwd"',
    'path="../escape.html"',
    'path="a/../b.html"',
    'path="C:\\\\win.html"',
    'path="http://x/y.html"',
    'path="has space.html"',
    'path="noextension"',
    'path=""',
  ])("refuses %j", (info) => {
    expect(parseFenceInfo(info).path).toBeUndefined();
  });

  it("refuses an absurdly long path", () => {
    expect(parseFenceInfo(`path="${"a".repeat(250)}.html"`).path).toBeUndefined();
  });
});

describe("scanFences with attributes", () => {
  it("still opens a fence that carries metadata", () => {
    const [b] = scanFences('```html path="index.html"\n<p>hi</p>\n```');
    expect(b.lang).toBe("html");
    expect(b.path).toBe("index.html");
    expect(b.code).toBe("<p>hi</p>");
    expect(b.closed).toBe(true);
  });

  // Regression: the old pattern required the info string to be empty, so any
  // fence with metadata was not recognised as a fence at all.
  it("opens a fence whose info string is not a path", () => {
    const [b] = scanFences("```js {1,3-4}\nconst a = 1;\n```");
    expect(b.lang).toBe("js");
    expect(b.path).toBeUndefined();
    expect(b.code).toBe("const a = 1;");
  });

  it("leaves a plain fence exactly as before", () => {
    const [b] = scanFences("```html\n<p>hi</p>\n```");
    expect(b.lang).toBe("html");
    expect(b.path).toBeUndefined();
  });
});

describe("a name that is not where it was asked for", () => {
  const css = Array.from({ length: 20 }, (_, i) => `.r${i} { margin: ${i}px }`).join("\n");
  const names = (text: string) => filesIn(text).map((f) => f.path);
  const fence = (head: string, code: string) => `\`\`\`${head}\n${code}\n\`\`\``;
  const page = (links: string) => `<!DOCTYPE html>\n<html>\n<head>${links}</head>\n<body>\n${"<p>line</p>\n".repeat(12)}</body>\n</html>`;

  it.each([
    ["beside the language", fence("css styles.css", css)],
    ["joined to the language", fence("css:styles.css", css)],
    ["instead of the language", fence("styles.css", css)],
    ["as a title", fence('css title="styles.css"', css)],
    ["as another word for path", fence('css filename="styles.css"', css)],
    ["in the first comment", fence("css", `/* styles.css */\n${css}`)],
    ["as a heading above", `### 2. \`styles.css\`\n\n${fence("css", css)}`],
    ["in bold above, with a word about it", `**styles.css** (the look)\n${fence("css", css)}`],
    ["in what to do with it", `Save this as \`styles.css\`:\n\n${fence("css", css)}`],
  ])("counts %s", (_where, text) => {
    expect(names(text)).toEqual(["styles.css"]);
    expect(filesIn(text)[0].lang).toBe("css");
  });

  it("knows a file in a folder, with or without the language", () => {
    const code = "export default function App() {\n  return <p>hi</p>;\n}";
    expect(names(fence('src/App.jsx path="src/App.jsx"', code))).toEqual(["src/App.jsx"]);
    expect(scanFences(fence("src/App.jsx", code))[0]).toMatchObject({ lang: "jsx", near: "src/App.jsx" });
    expect(scanFences(fence("jsx:src/App.jsx", code))[0]).toMatchObject({ lang: "jsx", near: "src/App.jsx" });
  });

  // As a free model wrote it, and as it was shown: a page without its look.
  it("finds a page's stylesheet and script, named beside their language, however short", () => {
    const text = [fence("html index.html", page('<link rel="stylesheet" href="styles.css"><script src="./script.js" defer></script>')), fence("css styles.css", "body { margin: 0 }"), fence("javascript script.js", "start();")].join("\n\n");
    expect(names(text)).toEqual(["index.html", "styles.css", "script.js"]);
    expect(withoutFiles(`${text}\n\nThere you are.`)).toBe("There you are.");
  });

  it("gives blocks without any name to the page that asks for them, from their first line on", () => {
    const html = fence("html", page('<link rel="stylesheet" href="css/styles.css"><script src="https://cdn.example.com/x.js"></script><script src="js/app.js"></script>'));
    expect(names(`${html}\n\n${fence("css", "body { margin: 0 }")}\n\n${fence("js", "start();")}`)).toEqual(["index.html", "css/styles.css", "js/app.js"]);
    expect(names(`${html}\n\n\`\`\`css\nbody {`)).toEqual(["index.html", "css/styles.css"]);
    // Nothing asks for a second one.
    expect(names(`${html}\n\n${fence("css", "body { margin: 0 }")}\n\n${fence("css", "a { color: red }")}`)).toEqual(["index.html", "css/styles.css"]);
  });

  it("calls two pages without a name by two names", () => {
    expect(names(`${fence("html", page(""))}\n\nOr:\n\n${fence("html", page("<title>b</title>"))}`)).toEqual(["index.html", "index-2.html"]);
  });

  it.each([
    ["a few lines that only show something", fence("js eslint.config.js", "export default [];")],
    ["a heading about a product", `### Node.js\n${fence("js", css)}`],
    ["a change", fence("diff styles.css", css)],
    ["a version", fence("python 3.11", css)],
    ["a sentence with a file in it", `In \`styles.css\`, change the first rule like this:\n${fence("css", css)}`],
    ["a name of another kind", `**package.json**\n${fence("bash", css)}`],
    ["the end of the block before", `${fence("text", "styles.css")}\n${fence("css", css)}`],
  ])("does not take %s for a file", (_what, text) => {
    expect(names(text)).toEqual([]);
  });

  it("remembers what only a few lines were shown of", () => {
    expect(shownIn(fence("css styles.css", "a { color: red }"))).toEqual([{ path: "styles.css", code: "a { color: red }" }]);
    expect(shownIn("Nothing here.")).toEqual([]);
  });

  it("does not take code in a sentence for the start of a block", () => {
    expect(scanFences("Run ```npm install``` first.\n```npm install```\nThen go on.")).toEqual([]);
  });
});
