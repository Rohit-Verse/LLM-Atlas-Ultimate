import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Babel from "@babel/standalone";
import { expect, test, type Page } from "@playwright/test";
import { errorClientScript, storageStubScript } from "../lib/chat/artifact-bridge";
import type { Transform } from "../lib/chat/artifact-bundle";
import { buildArtifactDoc, needsTransform } from "../lib/chat/artifact-doc";
import { navClientScript } from "../lib/chat/artifact-nav";
import { ARTIFACT_ALLOW, ARTIFACT_SANDBOX } from "../lib/chat/artifact-sandbox";
import { LIBRARIES, libraryGlobal } from "../lib/chat/page-libs";

/**
 * Pages as models write them, in the frame they run in.
 *
 * Each says "yes" in #out when it did in the frame what it does in a browser of
 * its own. That is the only way to know: everything between a page and its
 * frame, from the policy to the order of scripts, only shows here.
 *
 * No server and no model take part. The runtime files come from `public/`
 * (`node scripts/vendor-artifact-runtime.mjs` makes them).
 */

const ORIGIN = "https://atlas.test";

interface Sample {
  files: Record<string, string>;
  /** Told about the page, because it asks for something that is not there. */
  told?: RegExp;
}

async function open(page: Page, { files, told }: Sample) {
  const map = new Map(Object.entries(files));
  const [entry, code] = Object.entries(files)[0];
  const type = /\.html$/.test(entry) ? "html" : "react";
  const transform = needsTransform(entry, type, map) ? (Babel.transform as unknown as Transform) : undefined;
  const { doc, errors, warnings } = buildArtifactDoc({ files: map, entry, artifact: { type, code }, origin: ORIGIN, head: errorClientScript() + navClientScript() + storageStubScript(), transform });
  expect(errors).toEqual([]);
  if (told) expect(warnings.join("\n")).toMatch(told);
  else expect(warnings).toEqual([]);

  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>frame</title>" });
    try {
      return route.fulfill({ contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: readFileSync(join("public", path)) });
    } catch {
      return route.fulfill({ status: 404, body: "" });
    }
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(
    ([srcdoc, sandbox, allow]) => {
      const w = window as unknown as { said: string[] };
      w.said = [];
      addEventListener("message", (e) => e.data?.protocol === "atlas-artifact-error" && w.said.push(String(e.data.message)));
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", sandbox);
      f.allow = allow;
      f.style.cssText = "width:1000px;height:700px";
      f.srcdoc = srcdoc;
      document.body.append(f);
    },
    [doc, ARTIFACT_SANDBOX, ARTIFACT_ALLOW] as const,
  );
  await expect(page.frameLocator("iframe").locator("#out")).toHaveText("yes", { timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([]);
}

const OUT = "<p id=out>no</p>";
const YES = `document.getElementById("out").textContent="yes"`;
/** `yes` once the condition holds. */
const when = (condition: string) => `{const t=setInterval(()=>{if(${condition}){${YES};clearInterval(t)}},20)}`;
const html = (head: string, body: string) => `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n${head}\n</head>\n<body>\n${OUT}\n${body}\n</body>\n</html>`;
const page = (head: string, body: string, more: Record<string, string> = {}): Sample => ({ files: { "index.html": html(head, body), ...more } });

const SAMPLES: Record<string, Sample> = {
  // ── What a browser does ──
  "a form is submitted": page("", `<form id=f><input value=x><button id=b>Go</button></form><script>f.addEventListener("submit",e=>{e.preventDefault();${YES}});b.click()</script>`),
  "a script that waits runs after the page, with its styles": page('<script src="app.js" defer></script><link rel="stylesheet" href="css/style.css">', "", {
    "app.js": `if(getComputedStyle(document.body).color==="rgb(1, 2, 3)")${YES}`,
    "css/style.css": `@import "base.css"; body{background:url(../img/x.svg)}`,
    "css/base.css": "body{color:rgb(1,2,3)}",
    "img/x.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
  }),
  "modules import each other, data and later ones": page("", '<script type="module" src="./main.js"></script>', {
    "main.js": `import { x } from "./x.js"; import data from "./d.json"; const { default: z } = await import("./z.js"); if (x + data.y + z === "yes") ${YES}`,
    "x.js": 'export const x = "y"',
    "d.json": '{"y":"e"}',
    "z.js": 'export default "s"',
  }),
  "files and pictures of the project are read": page("", `<img id=a src="img/logo.svg"><script>fetch("./data/items.json").then(r=>r.json()).then(d=>${when('d.ok&&document.getElementById("a").naturalWidth===7')})</script>`, {
    "data/items.json": '{"ok":true}',
    "img/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"><path d="M0 0h7v7H0z"/></svg>',
  }),
  "it remembers, goes to an address and stores": page(
    "",
    `<script>document.cookie="a=b; path=/";localStorage.setItem("x","1");navigator.serviceWorker.register("sw.js");history.pushState({},"","/about");
const r=indexedDB.open("x",1);r.onupgradeneeded=()=>r.result.createObjectStore("s");r.onsuccess=()=>{if(document.cookie==="a=b"&&localStorage.getItem("x")==="1")${YES}}</script>`,
  ),
  "work runs beside the page": page("", `<script>new Worker(URL.createObjectURL(new Blob(["postMessage(1)"]))).onmessage=()=>${YES}</script>`),
  "a page without a head is one": { files: { "index.html": `<header>h</header>${OUT}<script>${YES}</script>` } },

  // ── What only looks as if it came from the web ──
  "pictures from the web are drawn": page("", `<img id=w src="https://images.unsplash.com/photo-1" alt="Hills"><div id=h style="background-image: linear-gradient(red,blue), url('https://images.unsplash.com/photo-2')"></div><script>${when('/^data:/.test(w.src)&&w.naturalWidth>50&&getComputedStyle(h).backgroundImage.includes("data:image")')}</script>`),
  "a request to the web is refused in plain words": page("", `<script>fetch("https://api.example.com/v1").catch(e=>{if(e.message.includes("no network"))${YES}})</script>`),
  "what is not there is told, and the page is shown": {
    ...page('<script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js"></script><script async src="https://www.googletagmanager.com/gtag/js?id=G"></script>', `<script>${YES}</script>`),
    told: /gsap\.min\.js, which is not available/,
  },
  "fonts come by a link and by an import": page(
    `<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600&family=Playfair+Display:ital,wght@0,400;1,700&display=swap" rel="stylesheet"><style>@import url('https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;500&display=swap');body{font-family:Poppins}</style>`,
    `<script>Promise.all(['600 16px Poppins','italic 700 16px "Playfair Display"','500 16px "Space Grotesk"'].map(f=>document.fonts.load(f))).then(r=>{if(r.every(f=>f.length))${YES}})</script>`,
  ),
  "icon fonts have their icons": page(
    '<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css"><link href="https://fonts.googleapis.com/icon?family=Material+Icons" rel="stylesheet">',
    `<i id=i class="fa-solid fa-house"></i><span id=m class="material-icons">home</span><script>Promise.all(['900 16px "Font Awesome 6 Free"','24px "Material Icons"'].map(f=>document.fonts.load(f))).then(r=>{if(r.every(f=>f.length)&&getComputedStyle(i,"::before").content.length>2&&m.getBoundingClientRect().width<30)${YES}})</script>`,
  ),

  // ── Ways to use a library ──
  "Tailwind takes its settings and @apply": page(
    `<script src="https://cdn.tailwindcss.com"></script><script>tailwind.config={theme:{extend:{colors:{brand:"#010203"}}}}</script><style type="text/tailwindcss">@layer components{.btn{@apply px-4 bg-brand}}</style>`,
    `<button id=b class="btn">x</button><div id=d class="bg-black bg-opacity-50">y</div><script>setTimeout(()=>{b.className="btn mt-[7px]"},300);${when('getComputedStyle(b).backgroundColor==="rgb(1, 2, 3)"&&getComputedStyle(b).paddingLeft==="16px"&&getComputedStyle(b).marginTop==="7px"&&getComputedStyle(d).backgroundColor==="rgba(0, 0, 0, 0.5)"')}</script>`,
  ),
  "Tailwind 4 takes its theme": page('<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script><style type="text/tailwindcss">@theme{--color-clifford:rgb(1 2 3)}</style>', `<b id=c class="text-clifford">x</b><script>${when('getComputedStyle(c).color==="rgb(1, 2, 3)"')}</script>`),
  "React comes by script tags": page(
    '<script src="https://unpkg.com/react@18/umd/react.development.js" crossorigin></script><script src="https://unpkg.com/react-dom@18/umd/react-dom.development.js" crossorigin></script><script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>',
    `<div id=root></div><script type="text/babel">const { useState } = React; function A(){ return <i>a</i> }</script><script type="text/babel">const { useState } = React; const App=()=>{React.useEffect(()=>{${YES}});return <A/>}; ReactDOM.createRoot(document.getElementById("root")).render(<App/>);</script>`,
  ),
  "an import map says where a library is": page(
    '<script type="importmap">{"imports":{"three":"https://unpkg.com/three@0.160.0/build/three.module.js","three/addons/":"https://unpkg.com/three@0.160.0/examples/jsm/"}}</script>',
    `<canvas id=c></canvas><script type="module">import * as THREE from "three"; import { OrbitControls } from "three/addons/controls/OrbitControls.js"; const r=new THREE.WebGLRenderer({canvas:document.getElementById("c")}); if(new OrbitControls(new THREE.PerspectiveCamera(),r.domElement).update&&THREE.CapsuleGeometry)${YES}</script>`,
  ),
  "a module comes from an address": page("", `<canvas id=c></canvas><script type="module">import { Chart, registerables } from "https://cdn.jsdelivr.net/npm/chart.js@4.4.0/+esm"; Chart.register(...registerables); new Chart(document.getElementById("c"),{type:"line",data:{labels:["a"],datasets:[{data:[1]}]}}); ${YES}</script>`),
  "a library that is only used is there": page("", `<script>d3.select("#out").text("yes")</script>`),
  "a page's own styles win over a library's": page(
    '<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet" integrity="sha384-x" crossorigin="anonymous"><style>.btn-primary{color:rgb(1,2,3)}</style>',
    `<button id=b class="btn btn-primary">x</button><script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js"></script><script>new bootstrap.Tooltip(b,{title:"t"});const s=getComputedStyle(b);if(s.color==="rgb(1, 2, 3)"&&s.display==="inline-block")${YES}</script>`,
  ),
  "Alpine starts by itself": { files: { "index.html": html('<script defer src="https://cdn.jsdelivr.net/npm/alpinejs@3.x.x/dist/cdn.min.js"></script>', "").replace(OUT, `<div x-data="{ m: 'yes' }"><p id=out x-text="m">no</p></div>`) } },

  // ── Projects ──
  "a Vite project starts": page("", '<div id="root"></div><script type="module" src="/src/main.tsx"></script>', {
    "src/main.tsx": `import { createRoot } from "react-dom/client"; import App from "./App"; import "./index.css"; createRoot(document.getElementById("root")!).render(<App/>)`,
    "src/App.tsx": `import { useEffect, useState } from "react"; import logo from "./assets/logo.png"; import { Menu } from "lucide-react"; import s from "./App.module.css"; import type { Foo } from "./types"; import { cn } from "@/lib/utils";
const id = <T,>(x: T): T => x;
export default function App(){ const [n]=useState<Foo|null>(null); useEffect(()=>{ if(document.querySelector("svg")&&getComputedStyle(document.querySelector("b")!).color==="rgb(4, 5, 6)")${YES} }); return <b className={cn(s.big,"x")}><img src={logo} alt="logo"/><Menu/>{id("hi")}{n}</b> }`,
    "src/index.css": "@tailwind base; @tailwind utilities; body{margin:0}",
    "src/App.module.css": ".big{color:rgb(4,5,6)}",
    "src/lib/utils.ts": `import { clsx, type ClassValue } from "clsx"; import { twMerge } from "tailwind-merge"; export const cn = (...a: ClassValue[]) => twMerge(clsx(a)); export const same = <T>(x: T) => x;`,
    "tailwind.config.js": `/** @type {import('tailwindcss').Config} */\nexport default { content: [], theme: { extend: {} }, plugins: [] }`,
  }),
  "one component is a page, with a chart and movement": {
    files: {
      "App.jsx": `import { useEffect } from "react"; import { BarChart, Bar } from "recharts"; import { motion } from "framer-motion";
// import gsap from "gsap";
export default function App(){ useEffect(()=>{ setTimeout(()=>{ if(getComputedStyle(document.querySelector("main")).backgroundColor==="rgb(15, 23, 42)"&&document.querySelector(".recharts-bar")) document.body.insertAdjacentHTML("beforeend","<p id=out>yes</p>") },700) },[]); return <main className="min-h-screen bg-slate-900 text-white p-8 flex"><motion.div animate={{x:1}}>a</motion.div><BarChart width={200} height={100} data={[{a:1}]}><Bar dataKey="a"/></BarChart></main> }`,
    },
  },
  "it has pages, a store and icons of another set": {
    files: {
      "App.jsx": `import { BrowserRouter, Routes, Route, Link } from "react-router-dom"; import { create } from "zustand"; import { FaGithub } from "react-icons/fa"; import { v4 } from "uuid"; import { Inter } from "next/font/google";
const useS = create((set) => ({ n: 0, add: () => set((s) => ({ n: s.n + 1 })) })); const inter = Inter({ subsets: ["latin"] });
function Home(){ const n = useS((s)=>s.n), add = useS((s)=>s.add); return <button id="b" onClick={add}>{n}</button> }
function About(){ return <p id="out">{useS((s)=>s.n)===1&&document.querySelector("nav svg")?"yes":"no"}</p> }
export default function App(){ return <BrowserRouter><nav className={inter.className}><Link id="l" to="/about">About</Link><FaGithub/>{v4().length}</nav><Routes><Route path="/" element={<Home/>}/><Route path="/about" element={<About/>}/></Routes></BrowserRouter> }
setTimeout(()=>{document.getElementById("b").click();document.getElementById("l").click()},200)`,
    },
  },
};

test.describe("a page in its frame", () => {
  for (const [name, sample] of Object.entries(SAMPLES)) test(name, ({ page }) => open(page, sample));
});

test("every library on the list is there, by a script tag and by an import", async ({ page: tab }) => {
  // Those with a name on `window`. The rest are styles, or are made by what uses them.
  const names = LIBRARIES.flatMap((l) => (l.global && l.title && l.script !== "tailwind.js" ? [l.names[0]] : []));
  const globals = names.map((name) => libraryGlobal({ name, path: "", version: "" })!);
  expect(names.length).toBeGreaterThan(30);
  const tags = names.map((n) => `<script src="https://cdn.jsdelivr.net/npm/${n}"></script>`).join("");
  await open(tab, page(tags, `<script>const gone=${JSON.stringify(globals)}.filter(g=>g.split(".").reduce((o,k)=>o&&o[k],window)==null);document.getElementById("out").textContent=gone.join()||"yes"</script>`));
  const imports = names.map((n, i) => `import * as m${i} from "${n}";`).join("\n");
  await open(tab, page("", `<script type="module" src="all.js"></script>`, { "all.js": `${imports}\nconst gone=[${names.map((n, i) => `[${JSON.stringify(n)},m${i}]`).join(",")}].filter(([,m])=>m.default==null&&Object.keys(m).length<2).map(([n])=>n);document.getElementById("out").textContent=gone.join()||"yes"` }));
});
