import { transform } from "@babel/standalone";
import { describe, expect, it } from "vitest";
import { errorClientScript } from "./artifact-bridge";
import type { Transform } from "./artifact-bundle";
import { buildArtifactDoc } from "./artifact-doc";
import { inlineRuntimeScripts } from "./artifact-runtime-inline";
import { placed, placeOf } from "./page-place";
import { scriptStart } from "./page-html";

const ORIGIN = "https://atlas.test";

/** The document of a project, and where in it each line with a mark stands. */
function built(files: Record<string, string>) {
  const map = new Map(Object.entries(files));
  const [entry, code] = Object.entries(files)[0];
  const { doc, errors } = buildArtifactDoc({ files: map, entry, artifact: { type: /\.html$/.test(entry) ? "html" : "react", code }, origin: ORIGIN, head: errorClientScript(), transform: transform as unknown as Transform });
  expect(errors).toEqual([]);
  const ran = inlineRuntimeScripts(doc, new Map([["react.js", "/* one */\nfunction boom(){}\n/* three */"]]));
  const lineOf = (mark: string) => ran.split("\n").findIndex((l) => l.includes(mark)) + 1;
  return { doc: ran, map, entry, lineOf, find: (mark: string) => placeOf(ran, lineOf(mark), map, entry) };
}

const PAGE = `<!DOCTYPE html>
<html>
<head>
<link rel="stylesheet" href="style.css">
<script src="https://cdn.jsdelivr.net/npm/react"></script>
</head>
<body>
<button id="a">Go</button>
<script>
  a.addEventListener("click", () => {
    broken();
  });
  b.addEventListener("click", () => {
    alsoBroken();
  });
</script>
<script src="app.js"></script>
</body>
</html>`;

describe("the place of a fault", () => {
  it("is the line of the page, whatever was put in before it", () => {
    const { doc, map, entry, lineOf, find } = built({ "index.html": PAGE, "style.css": "body {\n  color: red;\n}", "app.js": "const x = 1;\n\nmissing(x);" });
    expect(lineOf("    broken();")).toBeGreaterThan(20);
    expect(find("    broken();")).toEqual({ file: "index.html", line: 11, code: "broken();" });
    expect(find("missing(x);")).toEqual({ file: "app.js", line: 3, code: "missing(x);" });
    // Of two lines that read the same, the one with the same around it.
    const close = doc.split("\n").findIndex((l) => l.includes("alsoBroken()")) + 2;
    expect(placeOf(doc, close, map, entry)).toEqual({ file: "index.html", line: 15, code: "});" });
    // A library, and what is put in here, are not the project's.
    expect(find("/* three */")).toBeNull();
    expect(find("function describe(a)")).toBeNull();
    expect(placeOf(doc, 99_999, map, entry)).toBeNull();
  });

  it("is the line of the component", () => {
    const { find } = built({
      "App.jsx": 'import { useState } from "react";\nimport { total } from "./lib/sum";\n\nexport default function App() {\n  // How many there are.\n  const [n] = useState(0);\n\n  return (\n    <p>\n      {total(n)}\n      {n.missing.oneOfThem}\n    </p>\n  );\n}',
      "lib/sum.ts": 'export type Sum = {\n  a: number;\n};\n\nexport const total = (n: number): number => {\n  return n + notThere;\n};',
    });
    expect(find("oneOfThem")).toEqual({ file: "App.jsx", line: 11, code: "{n.missing.oneOfThem}" });
    expect(find("notThere")).toEqual({ file: "lib/sum.ts", line: 6, code: "return n + notThere;" });
  });

  it("is the line of a script written into the page, compiled or a module", () => {
    const page = (type: string, code: string) => `<html>\n<body>\n<div id="root"></div>\n<script>var first = 1;</script>\n<script type="${type}">\n${code}\n</script>\n</body>\n</html>`;
    const babel = built({ "index.html": page("text/babel", "const App = () => {\n  return <b>{here.itIs}</b>;\n};") });
    expect(babel.find("here.itIs")).toEqual({ file: "index.html", line: 7, code: "return <b>{here.itIs}</b>;" });
    const imported = built({ "index.html": page("module", 'import { x } from "./x.js";\n\nx.y.z.here();'), "x.js": "export const x = {};" });
    expect(imported.find(".here()")).toEqual({ file: "index.html", line: 8, code: "x.y.z.here();" });
  });

  it("counts from where such a script begins", () => {
    const html = '<p>\n<!-- <script>no</script> -->\n<script src="a.js"></script>\n<script\n  type="text/babel">\ncode</script>';
    expect(scriptStart("index.html", html, "index.html (script 2)")).toBe(5);
    expect(scriptStart("index.html", html, "index.html (script 3)")).toBeNull();
    expect(scriptStart("index.html", html, "app.js")).toBeNull();
  });
});

describe("a reported fault", () => {
  const { doc, map, entry, lineOf } = built({ "index.html": PAGE, "style.css": "", "app.js": "missing();" });

  it("says where it is in the project, and nothing of the document", () => {
    const at = lineOf("    broken();");
    expect(placed({ kind: "error", message: "Uncaught TypeError: x", line: at, after: 'pressing "Go"' }, doc, map, entry)).toEqual({
      kind: "error",
      message: "Uncaught TypeError: x",
      after: 'pressing "Go"',
      file: "index.html",
      line: 11,
      code: "broken();",
    });
    // A line that means nothing to anybody is not said.
    expect(placed({ kind: "error", message: "x", line: 2 }, doc, map, entry)).toEqual({ kind: "error", message: "x" });
  });

  it("is the first of the project's own on the way there", () => {
    const stack = `TypeError: x\n    at boom (about:srcdoc:${lineOf("function boom")}:3)\n    at HTMLButtonElement.<anonymous> (about:srcdoc:${lineOf("    broken();")}:5)`;
    expect(placed({ kind: "error", message: "Uncaught TypeError: x", line: lineOf("function boom"), stack }, doc, map, entry)).toMatchObject({ file: "index.html", line: 11 });
    // One that only comes as its stack keeps its words.
    expect(placed({ kind: "unhandledrejection", message: stack }, doc, map, entry)).toEqual({ kind: "unhandledrejection", message: "TypeError: x", file: "index.html", line: 11, code: "broken();" });
  });
});
