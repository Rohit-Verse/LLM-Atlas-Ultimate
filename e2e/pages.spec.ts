import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as Babel from "@babel/standalone";
import { expect, test, type Page } from "@playwright/test";
import { errorClientScript, storageStubScript, type ArtifactRuntimeError } from "../lib/chat/artifact-bridge";
import type { Transform } from "../lib/chat/artifact-bundle";
import { buildArtifactDoc, needsTransform } from "../lib/chat/artifact-doc";
import { navClientScript } from "../lib/chat/artifact-nav";
import { ARTIFACT_ALLOW, ARTIFACT_SANDBOX, TRIAL_SANDBOX } from "../lib/chat/artifact-sandbox";
import { LIBRARIES, libraryGlobal } from "../lib/chat/page-libs";
import { placed } from "../lib/chat/page-place";
import { watchScript } from "../lib/browser/bridge/script";
import { TRIED_PROTOCOL, tryOutScript } from "../lib/chat/page-tryout";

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

function build(files: Record<string, string>, head: string) {
  const map = new Map(Object.entries(files));
  const [entry, code] = Object.entries(files)[0];
  const type = /\.html$/.test(entry) ? "html" : "react";
  const transform = needsTransform(entry, type, map) ? (Babel.transform as unknown as Transform) : undefined;
  const built = buildArtifactDoc({ files: map, entry, artifact: { type, code }, origin: ORIGIN, head, transform });
  expect(built.errors).toEqual([]);
  return built;
}

/** An empty page at Atlas's address, which has the runtime files. */
async function home(page: Page) {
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
}

async function open(page: Page, { files, told }: Sample) {
  const { doc, warnings } = build(files, errorClientScript() + navClientScript() + storageStubScript());
  if (told) expect(warnings.join("\n")).toMatch(told);
  else expect(warnings).toEqual([]);

  await home(page);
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

test("a page takes the cursor only once somebody is in it", async ({ page: tab }) => {
  const { doc } = build(page("", `<input id=i placeholder=Name><script>i.focus();setTimeout(()=>i.focus(),100)</script>`).files, errorClientScript());
  await home(tab);
  await tab.evaluate(
    ([srcdoc, sandbox]) => {
      const box = document.createElement("textarea");
      document.body.append(box);
      box.focus();
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", sandbox);
      f.srcdoc = srcdoc;
      document.body.append(f);
    },
    [doc, ARTIFACT_SANDBOX] as const,
  );
  const field = tab.frameLocator("iframe").locator("#i");
  await expect(field).toBeVisible();
  await tab.waitForTimeout(300);
  await tab.keyboard.type("to Atlas");
  await expect(tab.locator("textarea")).toHaveValue("to Atlas");
  // Entering the page brings it to the field it asked for.
  await tab.evaluate(() => document.querySelector("iframe")!.focus());
  await tab.keyboard.type("Ada");
  await expect(field).toHaveValue("Ada");
});

// ── Trying a page out ──

/** Uses the page as Atlas does, in a frame out of sight. What it reported and where that is, and what had the cursor in the end. */
async function tryOut(page: Page, files: Record<string, string>) {
  const { doc } = build(files, errorClientScript() + storageStubScript() + watchScript() + tryOutScript());
  await home(page);
  const { reports, ...rest } = await page.evaluate(
    ([srcdoc, sandbox, tried]) =>
      new Promise<{ reports: ArtifactRuntimeError[]; at: string; loads: number }>((resolve) => {
        const reports: ArtifactRuntimeError[] = [];
        let loads = 0;
        const box = document.createElement("textarea");
        box.id = "message";
        document.body.append(box);
        box.focus();
        const host = document.createElement("div");
        host.style.cssText = "position:fixed;left:0;top:0;opacity:0;z-index:-1;width:1024px;height:768px;pointer-events:none";
        const f = document.createElement("iframe");
        f.setAttribute("sandbox", sandbox);
        f.style.cssText = "width:100%;height:100%;border:0";
        const end = () => resolve({ reports, at: document.activeElement?.id ?? "", loads });
        addEventListener("message", (e) => {
          if (e.source !== f.contentWindow) return;
          if (e.data?.protocol === tried) end();
          else if (e.data?.message) reports.push(e.data);
        });
        f.addEventListener("load", () => loads++);
        setTimeout(end, 8_000);
        f.srcdoc = srcdoc;
        host.append(f);
        document.body.append(host);
      }),
    [doc, TRIAL_SANDBOX, TRIED_PROTOCOL] as const,
  );
  const found = reports.map((e) => placed(e, doc, new Map(Object.entries(files)), Object.keys(files)[0]));
  return {
    ...rest,
    said: found.map((e) => e.message + (e.after ? ` | ${e.after}` : "")),
    where: found.map((e) => (e.file ? `${e.file}:${e.line} ${e.code}` : "")),
  };
}

/** Says something the way a page does that reports what it is doing. */
const SAY = "const say=(...a)=>console.error(...a);";

test.describe("a page is tried out by using it", () => {
  test("what breaks once a number is typed is found, with the step that broke it", async ({ page: tab }) => {
    const { said } = await tryOut(tab, page("", `<label>Amount <input type=number id=n></label><select id=u aria-label=Unit><option value=m>Metre<option value=km>Kilometre</select><p id=r></p>
<script>n.addEventListener("input",()=>{r.textContent=n.options[n.selectedIndex].value})</script>`).files);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/Cannot read properties of undefined.* \| entering "12" in "Amount"$/);
  });

  test("the place is the one in the file, in a script of its own, in a component and in a promise", async ({ page: tab }) => {
    const script = await tryOut(tab, page("", `<button id=a>Go</button><script src="app.js"></script>`, { "app.js": "// Starts here.\na.onclick = () => {\n  const el = null;\n  el.click();\n};" }).files);
    expect(script.where).toEqual(["app.js:4 el.click();"]);
    const component = await tryOut(tab, {
      "App.jsx": 'import { useState } from "react";\nimport { price } from "./price";\n\nexport default function App() {\n  const [n, setN] = useState(0);\n\n  return (\n    <main id="out">\n      <button onClick={() => setN(n + 1)}>More</button>\n      <b>{price(n)}</b>\n    </main>\n  );\n}',
      "price.js": "const LIST = [{ eur: 1 }];\n\nexport function price(n) {\n  // The second one is not there.\n  return LIST[n].eur;\n}",
    });
    expect(component.said[0]).toMatch(/Cannot read properties of undefined.* \| pressing "More"$/);
    expect(component.where[0]).toBe("price.js:5 return LIST[n].eur;");
    const promise = await tryOut(tab, page("", "<button id=a>Go</button>\n<script>\na.onclick = async () => {\n  await 0;\n  a.missing.click();\n};\n</script>").files);
    expect(promise.said[0]).toMatch(/^TypeError: Cannot read properties of undefined \(reading 'click'\) \| /);
    expect(promise.where).toEqual([expect.stringMatching(/^index\.html:\d+ a\.missing\.click\(\);$/)]);
  });

  test("a button nothing answers to and text nobody can see are found, and nothing else is", async ({ page: tab }) => {
    const { said } = await tryOut(tab, page("", `<style>#p{background:#eee;color:#e4e4e4}#fade{opacity:0;animation:in .2s .1s forwards}@keyframes in{to{opacity:1}}</style>
<h2 id=fade>Welcome</h2><p id=p>Opening hours</p><button>Subscribe</button><button id=a>Works</button><form onsubmit="return false"><input aria-label=Mail><button>Send</button></form><details><summary>More</summary>Text</details><nav onclick="0"><button>By its parent</button></nav>
<script>a.onclick=()=>{}</script>`).files);
    expect(said).toHaveLength(2);
    expect(said.join()).toContain('the button "Subscribe"');
    expect(said.join()).toContain("Opening hours");
  });

  test("a list in React is filled, ticked and emptied", async ({ page: tab }) => {
    const { said, at } = await tryOut(tab, {
      "App.jsx": `import { useEffect, useRef, useState } from "react";
export default function App() {
  const [items, setItems] = useState([]); const [text, setText] = useState(""); const box = useRef(null);
  useEffect(() => { box.current.focus(); console.error("items " + items.map((i) => i.text + (i.done ? " done" : "")).join()); }, [items]);
  const add = (e) => { e.preventDefault(); if (text) setItems([...items, { text, done: false }]); setText(""); };
  return <main id="out"><form onSubmit={add}><input ref={box} value={text} onChange={(e) => setText(e.target.value)} placeholder="New task" /><button>Add</button></form>
    {items.map((i, n) => <p key={n}><input type="checkbox" aria-label="Done" checked={i.done} onChange={() => setItems(items.map((x, k) => (k === n ? { ...x, done: !x.done } : x)))} /><button onClick={() => setItems(items.filter((_, k) => k !== n))}>Remove</button></p>)}</main>;
}`,
    });
    expect(said).toEqual(["items", 'items Test | pressing "Add"', 'items Test done | ticking "Done"', 'items | pressing "Remove"']);
    // It asked for the cursor each time, and never got it from the box somebody types in.
    expect(at).toBe("message");
  });

  test("what a tab shows is used once the tab is open", async ({ page: tab }) => {
    const { said } = await tryOut(tab, page("", `<button id=a>Weight</button><div id=p hidden><input id=k placeholder=Kilos><div id=d style="cursor:pointer">More</div></div>
<script>${SAY}a.onclick=()=>p.hidden=false;k.oninput=()=>say("typed "+k.value);d.onclick=()=>say("opened")</script>`).files);
    expect(said).toEqual(['typed Test | entering "Test" in "Kilos"', 'opened | pressing "More"']);
  });

  test("a game runs, takes its keys, and what breaks in a frame is found", async ({ page: tab }) => {
    const { said } = await tryOut(tab, page("", `<canvas id=c width=200 height=100></canvas><script>${SAY}let f=0;function draw(){if(++f===3)missing();else requestAnimationFrame(draw)}
c.addEventListener("pointerdown",e=>{c.setPointerCapture(e.pointerId);say("at "+Math.round(e.offsetX||e.clientX>0))});c.addEventListener("click",draw);
addEventListener("keydown",e=>e.keyCode===39&&say("right "+e.key))</script>`).files);
    expect(said.map((s) => s.split(" | ")[0])).toEqual(expect.arrayContaining([expect.stringMatching(/^at /), "Uncaught ReferenceError: missing is not defined", "right ArrowRight"]));
  });

  test("dialogs, full screen, the clipboard and links elsewhere do no harm", async ({ page: tab }) => {
    const { said, loads } = await tryOut(tab, page("", `<a href="https://example.com/">Away</a><a href="about.html">About</a><button id=a>Go</button>
<script>${SAY}a.onclick=async()=>{alert("x");if(!confirm("sure?"))say("no");await document.body.requestFullscreen();await navigator.clipboard?.writeText("x");open("https://example.com");say("name "+prompt("Name?"))}</script>`).files);
    expect(said).toEqual([expect.stringMatching(/^name Test/)]);
    expect(loads).toBe(1);
  });

  test("a page that starts itself again is used once", async ({ page: tab }) => {
    const { said, loads } = await tryOut(tab, page("", `<button id=a>Again</button><script>${SAY}say("start");a.onclick=()=>location.reload()</script>`).files);
    expect(said.map((s) => s.split(" | ")[0])).toEqual(["start", "start"]);
    expect(loads).toBe(2);
  });

  test("a page with nothing wrong has nothing to report, and is done soon", async ({ page: tab }) => {
    const from = Date.now();
    const { said } = await tryOut(tab, page("<style>button{padding:8px}</style>", `<h1>Calculator</h1><output id=o>0</output>${["7", "8", "9", "+", "4", "5", "6", "=", "C"].map((k) => `<button class=key>${k}</button>`).join("")}
<script>let s="";document.querySelectorAll(".key").forEach(b=>b.onclick=()=>{const k=b.textContent;if(k==="C")s="";else if(k==="="){s=String(s.split("+").reduce((a,x)=>a+Number(x),0))}else s+=k;o.textContent=s||"0"})</script>`).files);
    expect(said).toEqual([]);
    expect(Date.now() - from).toBeLessThan(5_000);
  });
});
