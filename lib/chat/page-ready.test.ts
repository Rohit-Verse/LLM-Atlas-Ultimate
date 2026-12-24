import { describe, expect, it } from "vitest";
import { waitsFor } from "./page-ready";

const there = (...paths: string[]) => new Map(paths.map((p) => [p, ""]));

describe("what a page still waits for", () => {
  it("is the stylesheets and scripts of its own that are not there", () => {
    const html = '<link rel="icon" href="icon.png"><link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet"><link rel="stylesheet" href="./css/styles.css"><script src="/app.js?v=2"></script>';
    expect(waitsFor("index.html", html, there("index.html"))).toEqual(["css/styles.css"]);
    expect(waitsFor("index.html", '<script src="/app.js"></script>', there())).toEqual(["app.js"]);
    expect(waitsFor("index.html", html, there("css/styles.css"))).toEqual([]);
    expect(waitsFor("site/index.html", '<script src="../shared/a.js"></script>', there("shared/a.js"))).toEqual([]);
    // As in a Vite project, where these are served from the root.
    expect(waitsFor("index.html", '<script src="/app.js"></script>', there("public/app.js"))).toEqual([]);
  });

  it("is the files a component imports, whichever ending they have", () => {
    const code = 'import React from "react";\nimport Card from "./components/Card";\nimport "@/styles.css";';
    expect(waitsFor("App.jsx", code, there("App.jsx"))).toEqual(["./components/Card", "@/styles.css"]);
    expect(waitsFor("App.jsx", code, there("components/Card.jsx", "src/styles.css"))).toEqual([]);
  });
});
