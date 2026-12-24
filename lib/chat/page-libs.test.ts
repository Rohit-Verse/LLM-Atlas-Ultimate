import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FONTS, LIBRARY_TITLES, fontFiles, fontNamed, libraryFile, libraryFiles, libraryGlobal, packageAt, packageOf, takenForGranted, usesTailwind } from "./page-libs";

const script = (url: string) => {
  const want = packageAt(url);
  return want && libraryFile(want, "script");
};
const style = (url: string) => {
  const want = packageAt(url);
  return want && libraryFile(want, "style");
};

describe("an address on a CDN", () => {
  it.each([
    ["https://cdn.jsdelivr.net/npm/chart.js", "chart.js"],
    ["https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js", "chart.js"],
    ["https://cdnjs.cloudflare.com/ajax/libs/Chart.js/3.9.1/chart.min.js", "chart.js"],
    ["//unpkg.com/react@18/umd/react.production.min.js", "react.js"],
    ["https://unpkg.com/lucide@latest", "lucide.js"],
    ["https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js", "three.js"],
    ["https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js", "three-addons.js"],
    ["https://code.jquery.com/jquery-3.7.1.min.js", "jquery.js"],
    ["https://ajax.googleapis.com/ajax/libs/jquery/3.6.0/jquery.min.js", "jquery.js"],
    ["https://d3js.org/d3.v7.min.js", "d3.js"],
    ["https://cdn.tailwindcss.com?plugins=forms", "tailwind.js"],
    ["https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4", "tailwind4.js"],
    ["https://kit.fontawesome.com/abc123.js", "font-awesome.js"],
    ["https://cdn.jsdelivr.net/gh/alpinejs/alpine@v2.8.2/dist/alpine.min.js", "alpine.js"],
    ["https://esm.sh/canvas-confetti@1.6.0", "confetti.js"],
    ["https://cdn.bootcdn.net/ajax/libs/echarts/5.4.3/echarts.min.js", "echarts.js"],
  ])("%s is served as %s", (url, file) => expect(script(url)).toBe(file));

  it.each([
    ["https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css", "bootstrap-css.js"],
    ["https://stackpath.bootstrapcdn.com/font-awesome/4.7.0/css/font-awesome.min.css", "font-awesome.js"],
    ["https://cdnjs.cloudflare.com/ajax/libs/tailwindcss/2.2.19/tailwind.min.css", "tailwind.js"],
    ["https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github-dark.min.css", "hljs-github-dark.js"],
    ["https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/nord.min.css", "hljs-atom-one-dark.js"],
  ])("%s has its styles in %s", (url, file) => expect(style(url)).toBe(file));

  it("is nothing we have when it is not", () => {
    expect(script("https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js")).toBeNull();
    expect(packageAt("https://example.com/x.js")).toBeNull();
  });
});

describe("an import", () => {
  const global = (spec: string) => {
    const want = packageOf(spec);
    return want && libraryGlobal(want);
  };
  it.each([
    ["react-dom/client", "ReactDOM"],
    ["https://cdn.jsdelivr.net/npm/chart.js@4.4.0/+esm", "Chart"],
    ["chart.js/auto", "Chart"],
    ["three/addons/controls/OrbitControls.js", "THREE"],
    ["motion/react", "Motion"],
    ["lodash/debounce", "_.debounce"],
    ["dayjs/plugin/relativeTime.js", "dayjs_plugin_relativeTime"],
    ["zustand/middleware", "AtlasExtras.zustandMiddleware"],
    ["next/font/google", "AtlasShims.nextFont"],
    ["@heroicons/react/24/outline", "AtlasShims.icons"],
    ["https://unpkg.com/vue@3/dist/vue.esm-browser.js", "Vue"],
  ])("of %s is %s", (spec, want) => expect(global(spec)).toBe(want));

  it("of anything else is nothing", () => expect(["gsap", "axios", "@/components/ui/button"].map(global)).toEqual([null, null, null]));
});

describe("the files of a library", () => {
  const files = (...specs: string[]) => libraryFiles(specs.map((s) => packageOf(s)!));
  it("come after what they need, and once", () => {
    expect(files("recharts", "react", "react-icons/fa")).toEqual(["react.js", "react-dom.js", "recharts.js", "atlas-shims.js", "lucide-react.js"]);
    expect(files("three/addons/controls/OrbitControls.js")).toEqual(["three.js", "three-addons.js"]);
  });

  it("are all made by the script that prepares them", () => {
    const made = readFileSync("scripts/vendor-artifact-runtime.mjs", "utf8");
    // Whatever ends in .js there is a file or, in a list of names, a package.
    const table = readFileSync("lib/chat/page-libs.ts", "utf8").replace(/(title: "[^"]*"|names: \[[^\]]*\])/g, "");
    const named = new Set([...table.matchAll(/"([\w-]+\.js)"/g)].map((m) => m[1]));
    expect(named.size).toBeGreaterThan(30);
    for (const f of named) if (!f.startsWith("font-") || f === "font-awesome.js") expect(made.includes(`"${f}"`), f).toBe(true);
    for (const f of ["github", "github-dark", "default", "atom-one-dark"]) expect(made).toContain(`"hljs-${f}.js"`);
    for (const f of FONTS) expect(made, f).toMatch(new RegExp(`"?${f}"?: `));
  });

  it("are told to a model by the names people use", () => {
    expect(LIBRARY_TITLES).toContain("Chart.js");
    expect(new Set(LIBRARY_TITLES).size).toBe(LIBRARY_TITLES.length);
  });
});

describe("a library nothing loads", () => {
  const names = (code: string) => takenForGranted(code).map((w) => w.name);
  it("is noticed when a script uses it all the same", () => {
    expect(names("new Chart(c, {}); const s = new THREE.Scene(); indexedDB.open('x')")).toEqual(["chart.js", "three", "indexeddb"]);
  });
  it("is not one that the page has something of its own for", () => {
    expect(names("class Chart {} new Chart(); const math = {}; math.add()")).toEqual([]);
    expect(names("this.chart.Chart(1); my.d3.select()")).toEqual([]);
  });
});

describe("web fonts", () => {
  it("are found in the address that asks for them", () => {
    expect(fontFiles("https://fonts.googleapis.com/css2?family=Inter:wght@400;600&amp;family=Playfair+Display:ital,wght@0,400;1,700&family=Nobody&display=swap")).toEqual(["font-inter.js", "font-playfair-display.js"]);
    expect(fontFiles("https://fonts.googleapis.com/css?family=Poppins:400|Lora")).toEqual(["font-poppins.js", "font-lora.js"]);
    expect(fontFiles("https://fonts.googleapis.com/icon?family=Material+Icons")).toEqual(["material-icons.js"]);
    expect(fontFiles("https://example.com/a.css")).toBeNull();
  });
  it("are found by the name they are imported under", () => {
    expect([fontNamed("Space_Grotesk"), fontNamed("@fontsource/press-start-2p/400.css"), fontNamed("Nobody")]).toEqual(["font-space-grotesk.js", "font-press-start-2p.js", null]);
  });
});

describe("Tailwind", () => {
  it("is told by three of its classes", () => {
    expect(usesTailwind('<div className="mx-auto max-w-3xl rounded-lg bg-slate-900" />')).toBe(true);
    expect(usesTailwind("<div className={`grid gap-4 p-8 md:grid-cols-2`} />")).toBe(true);
  });
  it("is not made out of a page's own class names, or of its CSS", () => {
    expect(usesTailwind('<div class="site-header block"><p class="lead subtitle">x</p></div>')).toBe(false);
    expect(usesTailwind(".card { display: flex; gap: 1rem; padding: 2rem; }")).toBe(false);
  });
});
