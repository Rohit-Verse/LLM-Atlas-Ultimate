import * as Babel from "@babel/standalone";
import { describe, expect, it } from "vitest";
import { MAX_BUNDLE_BYTES, bundleModules, compileScript, mountModule, runModule, scanImports, type Transform } from "./artifact-bundle";
import { pageNotes } from "./page-css";

/**
 * The real Babel, and the result is run: that `require` and Babel's idea of a
 * module fit together is the whole point, and a stand-in would assume it.
 */
const transform = Babel.transform as unknown as Transform;

function bundle(files: Record<string, string>, map?: Record<string, string>) {
  const notes = pageNotes();
  return { ...bundleModules(Object.keys(files)[0], new Map(Object.entries(files)), transform, notes, map), notes };
}

const ELEMENT = { $$typeof: Symbol.for("react.element") };
const LIBRARIES = {
  React: { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ ...ELEMENT, type, props, children }), useState: (v: unknown) => [v, () => {}] },
  LucideReact: { __esModule: true, Rocket: "a rocket" },
  Chart: Object.assign(function Chart() {}, { version: "4" }),
  _: { debounce: (f: unknown) => f },
};

/** What the first file exports when it runs in a page. */
async function run(files: Record<string, string>, map?: Record<string, string>): Promise<Record<string, unknown>> {
  const { code, errors } = bundle(files, map);
  expect(errors).toEqual([]);
  const window: Record<string, unknown> = { ...LIBRARIES };
  const out = new Function("window", `${code}\nreturn ${runModule(Object.keys(files)[0]).replace(/;$/, "")}`)(window) as Record<string, unknown>;
  await new Promise((r) => setTimeout(r));
  return out;
}

/** What is on the page after a component file ran. */
function shown(files: Record<string, string>, already = false): unknown {
  const { code, errors } = bundle(files);
  expect(errors).toEqual([]);
  let drawn: unknown = null;
  const root = { hasChildNodes: () => already };
  const ReactDOM = { createRoot: () => ({ render: (el: unknown) => (drawn = el) }) };
  new Function("window", "document", "React", "ReactDOM", `${code}\n${mountModule(Object.keys(files)[0])}`)({ ...LIBRARIES, ReactDOM }, { getElementById: () => root }, LIBRARIES.React, ReactDOM);
  return drawn;
}

describe("the modules of a project", () => {
  it("hand each other what they export", async () => {
    const out = await run({
      "main.js": `import A, { b, c as d } from "./a"; import * as all from "./a"; export { b as again } from "./a"; export const got = [A, b, d, Object.keys(all).length];`,
      "a.js": `export default "A"; export const b = "b"; export const c = "c";`,
    });
    expect(out.got).toEqual(["A", "b", "c", 3]);
    expect(out.again).toBe("b");
  });

  it("keep to themselves what they do not export", async () => {
    const out = await run({
      "main.js": `import one from "./one/Card"; import two from "./two/Card"; const Card = 0; export const got = [one, two, Card];`,
      "one/Card.jsx": `const Card = "one"; export default Card;`,
      "two/Card.jsx": `const Card = "two"; export default Card;`,
    });
    expect(out.got).toEqual(["one", "two", 0]);
  });

  it("may import each other", async () => {
    const out = await run({ "a.js": `import { b } from "./b"; export const a = "a"; export const both = () => a + b();`, "b.js": `import { a } from "./a"; export const b = () => a + "b";` });
    expect((out.both as () => string)()).toBe("aab");
  });

  it("run once, however many ask for them", async () => {
    const out = await run({ "main.js": `import "./x"; import "./y"; import { count } from "./n"; export const got = count.n;`, "x.js": `import { count } from "./n"; count.n++`, "y.js": `import { count } from "./n"; count.n++`, "n.js": `export const count = { n: 0 };` });
    expect(out.got).toBe(2);
  });

  it("may be TypeScript, with types that are gone when it runs", async () => {
    const out = await run({
      "main.ts": `import type { Shape } from "./types"; import { type Other, area } from "./area"; const id = <T>(x: T): T => x; enum E { A = 3 } export const got: number = id(area({ w: 2 } as Shape)) + E.A;`,
      "area.ts": `export interface Other { x: string } export function area(s: { w: number }) { return s.w * 2 }`,
    });
    expect(out.got).toBe(7);
  });

  it("may load one later, wait for something and read settings of a build", async () => {
    const out = await run({ "main.js": `const { default: v } = await import("./late.js"); export const got = [v, import.meta.env.PROD, import.meta.env.VITE_KEY];`, "late.js": `export default "late"` });
    expect(await out).toMatchObject({});
    expect(bundle({ "main.js": `import "./late"`, "late.js": `await 1` }).errors.join()).toContain("`await` outside a function only works in the script the page starts with");
  });

  it("may import data, text, styles and pictures", async () => {
    const files = { "main.js": `import d from "./d.json"; import t from "./t.md"; import logo from "./logo.svg"; import photo from "./photo.png"; import s from "./a.module.css"; import "./b.css"; export const got = [d.x, t, logo, photo, s.big, s.veryBig];`, "d.json": `{"x":1}`, "t.md": "# T", "logo.svg": "<svg/>", "a.module.css": ".big{} .very-big:hover{}", "b.css": "p{}" };
    const got = (await run(files)).got as string[];
    expect(got.slice(0, 3)).toEqual([1, "# T", "data:image/svg+xml,%3Csvg%2F%3E"]);
    expect(got[3]).toMatch(/^data:image\/svg/);
    expect(got.slice(4)).toEqual(["big", "very-big"]);
    expect(bundle(files).styles.map((s) => s.path)).toEqual(["a.module.css", "b.css"]);
  });
});

describe("an import of a library", () => {
  it("gives what is on the page, as a module", async () => {
    const out = await run({ "main.jsx": `import React, { useState } from "react"; import { Rocket } from "lucide-react"; import Chart, { Chart as C, version } from "chart.js/auto"; import debounce from "lodash/debounce"; export const got = [useState(1)[0], Rocket, Chart === C, version, typeof debounce, typeof React.createElement];` });
    expect(out.got).toEqual([1, "a rocket", true, "4", "function", "function"]);
  });

  it("is noted, so its file gets onto the page", () => {
    const { notes } = bundle({ "App.jsx": `import { Rocket } from "lucide-react"; import { Inter as Body } from "next/font/google"; import "@fontsource/lora"; export default () => <Rocket/>` });
    expect(notes.libraries.map((l) => l.name)).toEqual(expect.arrayContaining(["lucide-react", "next", "react-dom"]));
    expect([...notes.runtime].sort()).toEqual(["font-inter.js", "font-lora.js"]);
  });

  it("goes by the import map of the page", async () => {
    expect((await run({ "main.js": `import { version } from "charts"; import x from "app/x.js"; export const got = [version, x]`, "lib/x.js": `export default 2` }, { charts: "https://esm.sh/chart.js@4", "app/": "./lib/" })).got).toEqual(["4", 2]);
  });

  it("is not there for one that is commented out or only a type", () => {
    expect(bundle({ "a.tsx": `// import gsap from "gsap";\n/* import x from "axios" */\nimport type { Y } from "some-types"; export default 1 as unknown as Y;` }).errors).toEqual([]);
  });

  it("that is not here says what is", () => {
    const { errors } = bundle({ "a.js": `import gsap from "gsap"; gsap.to()` });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^a\.js: cannot resolve import "gsap"\. .*Chart\.js.*write that part yourself\.$/);
  });
});

describe("what cannot run", () => {
  it("is named with its file", () => {
    expect(bundle({ "a.js": `import "./gone"` }).errors).toEqual([`a.js: cannot resolve import "./gone".`]);
    expect(bundle({ "a.jsx": `export default () => <div>` }).errors[0]).toMatch(/^a\.jsx: /);
    expect(bundle({ "a.js": `import "./d.json"`, "d.json": "{" }).errors[0]).toMatch(/^d\.json: /);
    expect(bundleModules("a.js", new Map(), transform, pageNotes()).errors).toEqual(['Entry file "a.js" not found.']);
  });

  it("is not a stylesheet that is still to be written", () => {
    const { errors, notes } = bundle({ "a.js": `import "./a.css"; import v from "./clip.mp4"` });
    expect(errors).toEqual([]);
    expect([...notes.warnings]).toEqual(["a.js uses the stylesheet ./a.css, which does not exist yet. Create that file, or take the reference out of a.js."]);
  });

  it("is a project that is too large", () => {
    expect(bundle({ "a.js": "x".repeat(MAX_BUNDLE_BYTES + 1) }).errors.join()).toContain("over the 2048 KB");
  });
});

describe("a component file", () => {
  it("is shown by what it exports", () => {
    expect(shown({ "App.jsx": `export default function App(){ return <p/> }` })).toMatchObject({ type: expect.any(Function) });
    expect(shown({ "App.jsx": `export function App(){ return <p/> }` })).toMatchObject({ type: expect.any(Function) });
  });

  it("is left alone when it has drawn itself, or exports nothing to draw", () => {
    expect(shown({ "App.jsx": `export default () => <p/>` }, true)).toBeNull();
    expect(shown({ "App.jsx": `export const x = 1` })).toBeNull();
  });
});

describe("a script with JSX", () => {
  it("can repeat a name that another one has", () => {
    const code = compileScript("a", `const { useState } = React; let n: number = 1; const A = () => <b>{n}</b>;`, transform);
    expect(code).not.toMatch(/\b(const|let)\b/);
    expect(code).toContain("React.createElement");
  });
});

describe("scanImports", () => {
  it("finds every way to write one, once", () => {
    const code = `import React from "react";\nimport { a,\n b } from './a';\nimport './styles.css';\nexport { c } from "./c";\nconst d = await import("./d"), e = require("./e"), again = require("./a");\n// import x from "./no";`;
    expect(scanImports(code).sort()).toEqual(["./a", "./c", "./d", "./e", "./styles.css", "react"]);
  });
});
