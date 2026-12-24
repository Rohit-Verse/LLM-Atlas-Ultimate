import * as Babel from "@babel/standalone";
import { describe, expect, it } from "vitest";
import type { Transform } from "./artifact-bundle";
import { assemblePage, attributesOf, pageNeedsBabel } from "./page-html";

const transform = Babel.transform as unknown as Transform;
const ORIGIN = "https://atlas.test";
/** The page made of these files, the first of which is the page itself. */
function made(files: Record<string, string>, babel = true) {
  const [entry, html] = Object.entries(files)[0];
  return assemblePage({ entry, html, files: new Map(Object.entries(files)), origin: ORIGIN, transform: babel ? transform : undefined });
}
const page = (head: string, body = "") => `<!DOCTYPE html><html><head>${head}</head><body>${body}<p>end</p></body></html>`;
const order = (html: string, ...texts: string[]) => {
  const at = texts.map((t) => html.indexOf(t));
  expect(at.every((x) => x >= 0), `${JSON.stringify(at)} in ${html.slice(0, 900)}`).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
};
const runtime = (html: string) => [...html.matchAll(/artifact-runtime\/([\w.-]+)"/g)].map((m) => m[1]);

describe("a page and its own files", () => {
  it("has them inside it, where it names them", () => {
    const { html, warnings } = made({ "index.html": page('<link rel="stylesheet" href="css/a.css"><style>p{}</style>', '<script src="./app.js"></script>'), "css/a.css": "h1{color:red}", "app.js": 'log("</script>")' });
    order(html, "h1{color:red}", "<style>p{}</style>", 'log("<\\/script>")', "<p>end</p>");
    expect(warnings).toEqual([]);
  });

  it("runs a script that waits for the page after it, and modules after that", () => {
    const { html } = made({ "index.html": page('<script defer src="a.js"></script><script type="module" src="b.js"></script><script src="now.js"></script>'), "a.js": "first()", "b.js": 'import "./c.js"; second()', "c.js": "third()", "now.js": "zero()" });
    order(html, "zero()", "<p>end</p>", "first()", '__atlas_require("b.js")', "</body>");
  });

  it("says what is still to be written, and shows the rest", () => {
    const { html, errors, warnings } = made({ "index.html": page('<link rel=stylesheet href=missing.css><script src="nope.js"></script>', "Hello") });
    expect(errors).toEqual([]);
    expect(warnings).toEqual(["index.html uses the stylesheet missing.css, which does not exist yet. Create that file, or take the reference out of index.html.", "index.html uses the script nope.js, which does not exist yet. Create that file, or take the reference out of index.html."]);
    expect(html).toContain("Hello");
    expect(html).not.toContain("nope.js");
  });

  it("keeps what only looks like a script or a stylesheet of the page", () => {
    const source = page('<!-- <script src="old.js"></script> -->', `<script type="application/json">{"a":1}</script><script>w.write('<link rel="stylesheet" href="x.css"></body>')</script>`);
    const { html, warnings } = made({ "index.html": source });
    expect(html).toBe(source.replace("</body>')</script>", "</body>')</script>"));
    expect(warnings).toEqual([]);
  });

  it("puts one stylesheet into another, and its pictures into it", () => {
    const { html } = made({ "index.html": page('<link rel="stylesheet" href="css/a.css">'), "css/a.css": '@import url("b.css") print; a{background:url(../i.svg)} b{background:url("https://x.y/z.jpg")}', "css/b.css": '@import "a.css"; i{}', "i.svg": "<svg viewBox='0 0 1 1'/>" });
    expect(html).toContain("@media print {\n i{}\n}");
    expect(html).toContain(`url("data:image/svg+xml,%3Csvg%20viewBox%3D%270`);
    expect(html).not.toContain("https://x.y");
  });

  it("puts something in the place of a picture from the web in a style attribute", () => {
    const { html } = made({ "index.html": page("", `<div style="color:red;background:url('https://x.y/a.jpg')">x</div>`) });
    expect(html).toMatch(/style="color:red;background:url\('data:image\/svg\+xml,[^"]*'\)"/);
  });
});

describe("what a page loads from the web", () => {
  it("is served from here, in its place", () => {
    const { html, warnings } = made({ "index.html": page('<link rel="preconnect" href="https://fonts.gstatic.com"><link href="https://fonts.googleapis.com/css2?family=Inter&display=swap" rel="stylesheet"><script src="https://cdn.jsdelivr.net/npm/chart.js"></script>', "<script>new Chart()</script>") });
    order(html, "font-inter.js", "chart.js", "new Chart()");
    expect(html).not.toMatch(/googleapis|gstatic|jsdelivr/);
    expect(warnings).toEqual([]);
  });

  it("is there once, with what it needs", () => {
    const { html, head } = made({ "index.html": page('<script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js"></script><script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>') });
    expect(runtime(head + html)).toEqual(["react.js", "react-dom.js"]);
  });

  it("is told when it is not here, and what is", () => {
    const { warnings } = made({ "index.html": page('<script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js?x=1"></script>') });
    expect(warnings[0]).toMatch(/^index\.html loads the script https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/gsap\/3\.12\.2\/gsap\.min\.js, which is not available.*Chart\.js/);
  });

  it("is left out without a word when a preview has no use for it", () => {
    const { html, warnings } = made({ "index.html": page('<script async src="https://www.googletagmanager.com/gtag/js?id=G"></script><script src="https://unpkg.com/@babel/standalone/babel.min.js"></script><link rel="icon" href="favicon.ico">') });
    expect(warnings).toEqual([]);
    expect(html).toBe(page(""));
  });

  it("is there although the page forgot to load it", () => {
    expect(runtime(made({ "index.html": page("", "<script>d3.select('p')</script>") }).head)).toEqual(["d3.js"]);
  });
});

describe("Tailwind", () => {
  it("is put in for a page that is written in it", () => {
    expect(runtime(made({ "index.html": page("", '<div class="flex gap-4 p-8">x</div>') }).head)).toEqual(["tailwind.js"]);
    expect(runtime(made({ "index.html": page("", '<div class="hero">x</div>') }).head)).toEqual([]);
  });

  it("stands where the page has it, before its settings", () => {
    const { html, head } = made({ "index.html": page('<script src="https://cdn.tailwindcss.com"></script><script>tailwind.config={}</script>', '<div class="flex gap-4 p-8">x</div>') });
    expect(head).toBe("");
    order(html, "tailwind.js", "tailwind.config={}");
  });

  it("reads the settings and styles of a project", () => {
    const { html, head } = made({ "index.html": page('<link rel="stylesheet" href="src/index.css">'), "src/index.css": "@tailwind base; .btn{@apply px-4}", "tailwind.config.js": "import x from 'y';\nexport default { theme: { extend: {} } }" });
    expect(head).toContain("module.exports = { theme: { extend: {} } }");
    expect(head).not.toContain("import x");
    expect(html).toContain('<style type="text/tailwindcss" data-from="src/index.css">');
  });

  it("is the fourth version for styles written for it", () => {
    expect(runtime(made({ "index.html": page("<style>@import 'tailwindcss'; @theme{--color-a:red}</style>") }).head)).toEqual(["tailwind4.js"]);
  });
});

describe("scripts that need Babel", () => {
  const needs = (files: Record<string, string>) => pageNeedsBabel("index.html", files["index.html"], new Map(Object.entries(files)));
  it("are those with an import, JSX or types", () => {
    expect(needs({ "index.html": '<script>a()</script><script type="module">b()</script><script type="module" src="c.js"></script>', "c.js": "c()" })).toBe(false);
    expect(needs({ "index.html": '<script type="module">import "./c.js"</script>', "c.js": "" })).toBe(true);
    expect(needs({ "index.html": '<script type="module" src="main.tsx"></script>', "main.tsx": "a()" })).toBe(true);
    expect(needs({ "index.html": '<script type="text/babel">a()</script>' })).toBe(true);
  });

  it("may say the same thing twice, as they can in a browser with Babel", () => {
    const { html } = made({ "index.html": page("", '<script type="text/babel">const { useState } = React;</script><script type="text/babel">const { useState } = React; <A/></script>') });
    expect(html.match(/var \{\s*useState/g)).toHaveLength(2);
    expect(html).toContain("React.createElement(A");
  });

  it("bring their libraries with them, by an import map too", () => {
    const { html } = made({ "index.html": page('<script type="importmap">{"imports":{"3d":"https://esm.sh/three@0.160.0","3d/":"https://esm.sh/three@0.160.0/examples/jsm/"}}</script>', '<script type="module">import * as T from "3d"; import { OrbitControls } from "3d/controls/OrbitControls.js"; new T.Scene()</script>') });
    expect(runtime(html)).toEqual(["three.js", "three-addons.js"]);
    expect(html).not.toContain("importmap");
  });

  it("are told to be wrong, and the page is shown all the same", () => {
    const { html, errors, warnings } = made({ "index.html": page("", 'Hello<script type="module">import "./gone.js"</script>') });
    expect(errors).toEqual([]);
    expect(warnings).toEqual(['index.html (script 1): cannot resolve import "./gone.js".']);
    expect(html).toContain("Hello");
  });

  it("cannot be read without it", () => {
    expect(made({ "index.html": page("", '<script type="module">import "./a.js"</script>'), "a.js": "" }, false).warnings.join()).toContain("no JavaScript transform");
  });
});

describe("the attributes of a tag", () => {
  it("are read however they are written", () => {
    expect(attributesOf(` SRC='a&amp;b' defer async=async data-x="1 > 2"`)).toEqual({ src: "a&b", defer: "", async: "async", "data-x": "1 > 2" });
  });
});
