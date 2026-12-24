// Puts the libraries a page may use into public/artifact-runtime/.
//
// A page made in Chat or Code runs in a frame that reaches no address but this
// one (see lib/chat/artifact-sandbox.ts), and models write pages that load
// Chart.js, Font Awesome or Tailwind from a CDN. So the well-known ones are
// served from here, and lib/chat/page-libs.ts swaps the addresses. Nobody else
// learns who looks at which page, and a page works without a connection.
//
// Every one of them is a script, stylesheets and fonts too. On localhost the
// frame may not load anything at all, so there the scripts are written into the
// page (lib/chat/artifact-runtime-inline.ts), and one way is enough to keep.
//
// The folder is not in git. This runs from `postinstall` and `prebuild`, so a
// clean checkout and a build both have it. Something missing is told and
// skipped: failing here would block `npm ci`.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const modules = join(root, "node_modules");
const outDir = join(root, "public", "artifact-runtime");
const text = (path) => readFile(join(modules, path), "utf8");

/** Used as they are published. Several are joined in this order. */
const SCRIPTS = {
  "react.js": ["react/umd/react.production.min.js"],
  "react-dom.js": ["react-dom/umd/react-dom.production.min.js"],
  // It looks for PropTypes on the page, and without them nothing of it loads.
  "recharts.js": ["prop-types/prop-types.min.js", "recharts/umd/Recharts.js"],
  "framer-motion.js": ["framer-motion/dist/framer-motion.js"],
  "lucide-react.js": ["lucide-react/dist/umd/lucide-react.min.js"],
  "react-router-dom.js": [
    "@remix-run/router/dist/router.umd.min.js",
    "react-router/dist/umd/react-router.production.min.js",
    "react-router-dom/dist/umd/react-router-dom.production.min.js",
    // The frame has no address of its own to change, so the router keeps the place in memory.
    { text: `(function(r){r.BrowserRouter=r.HashRouter=function(p){return React.createElement(r.MemoryRouter,null,p.children)};r.createBrowserRouter=r.createHashRouter=function(a){return r.createMemoryRouter(a)}})(ReactRouterDOM);` },
  ],
  "vue.js": ["vue/dist/vue.global.prod.js"],
  "alpine.js": ["alpinejs/dist/cdn.min.js"],
  "jquery.js": ["jquery/dist/jquery.min.js"],
  "bootstrap.js": ["bootstrap/dist/js/bootstrap.bundle.min.js"],
  "tailwind4.js": [{ text: "window.tailwind=window.tailwind||{};" }, "@tailwindcss/browser/dist/index.global.js"],
  // Everything is registered in this build. Those who import it do so themselves.
  "chart.js": ["chart.js/dist/chart.umd.min.js", { text: "Chart.registerables=Chart.registerables||[];" }],
  "d3.js": ["d3/dist/d3.min.js"],
  "echarts.js": ["echarts/dist/echarts.min.js"],
  "three.js": ["three/build/three.min.js"],
  "p5.js": ["p5/lib/p5.min.js"],
  "matter.js": ["matter-js/build/matter.min.js"],
  "tone.js": ["tone/build/Tone.js"],
  "anime.js": ["animejs/lib/anime.min.js"],
  "confetti.js": ["canvas-confetti/dist/confetti.browser.js"],
  "aos.js": ["aos/dist/aos.js"],
  "swiper.js": ["swiper/swiper-bundle.min.js"],
  "sortable.js": ["sortablejs/Sortable.min.js"],
  "lucide.js": ["lucide/dist/umd/lucide.min.js"],
  "lodash.js": ["lodash/lodash.min.js"],
  "dayjs.js": [
    "dayjs/dayjs.min.js",
    ...["relativeTime", "duration", "customParseFormat", "localizedFormat", "advancedFormat", "isBetween", "isSameOrAfter", "isSameOrBefore", "isToday", "isoWeek", "weekOfYear", "dayOfYear", "calendar", "utc", "timezone"].map((p) => `dayjs/plugin/${p}.js`),
  ],
  "moment.js": ["moment/min/moment.min.js"],
  "date-fns.js": ["date-fns/cdn.min.js"],
  "mathjs.js": ["mathjs/lib/browser/math.js"],
  "papaparse.js": ["papaparse/papaparse.min.js"],
  "xlsx.js": ["xlsx/dist/xlsx.full.min.js"],
  "marked.js": ["marked/lib/marked.umd.js"],
  "dompurify.js": ["dompurify/dist/purify.min.js"],
  "highlight.js": ["@highlightjs/cdn-assets/highlight.min.js"],
  "html2canvas.js": ["html2canvas/dist/html2canvas.min.js"],
  "jspdf.js": ["jspdf/dist/jspdf.umd.min.js"],
  "qrcodejs.js": ["qrcodejs/qrcode.min.js"],
  "qrcode.js": ["qrcode/build/qrcode.min.js"],
};

/** Stylesheets. The pictures and fonts they name are put into them. */
const STYLES = {
  "bootstrap-css.js": ["bootstrap/dist/css/bootstrap.min.css"],
  "bootstrap-icons.js": ["bootstrap-icons/font/bootstrap-icons.min.css"],
  "font-awesome.js": ["@fortawesome/fontawesome-free/css/all.min.css", "@fortawesome/fontawesome-free/css/v4-shims.min.css"],
  // The newer Material Symbols go by the same names, and look much the same. So
  // do the two styles that are left out.
  "material-icons.js": [
    "material-icons/iconfont/filled.css",
    "material-icons/iconfont/outlined.css",
    "material-icons/iconfont/round.css",
    {
      text: [
        ["material-symbols-outlined", "Material Icons Outlined"],
        ["material-symbols-rounded", "Material Icons Round"],
        ["material-symbols-sharp", "Material Icons"],
        ["material-icons-sharp", "Material Icons"],
        ["material-icons-two-tone", "Material Icons Outlined"],
      ]
        .map(([name, font]) => `.${name}{font-family:"${font}";font-weight:normal;font-style:normal;font-size:24px;line-height:1;letter-spacing:normal;text-transform:none;display:inline-block;white-space:nowrap;word-wrap:normal;direction:ltr;font-feature-settings:"liga"}`)
        .join(""),
    },
  ],
  "normalize.js": ["normalize.css/normalize.css"],
  "aos-css.js": ["aos/dist/aos.css"],
  "swiper-css.js": ["swiper/swiper-bundle.min.css"],
  "hljs-default.js": ["@highlightjs/cdn-assets/styles/default.min.css"],
  "hljs-github.js": ["@highlightjs/cdn-assets/styles/github.min.css"],
  "hljs-github-dark.js": ["@highlightjs/cdn-assets/styles/github-dark.min.css"],
  "hljs-atom-one-dark.js": ["@highlightjs/cdn-assets/styles/atom-one-dark.min.css"],
};

/** Web fonts, the letters of western languages: one file for all weights, or one for each. */
const FONTS = {
  Inter: "inter",
  Roboto: "roboto",
  Poppins: ["poppins", 300, 400, 500, 600, 700, 800],
  Montserrat: "montserrat",
  Outfit: "outfit",
  "DM Sans": "dm-sans",
  "Plus Jakarta Sans": "plus-jakarta-sans",
  "Space Grotesk": "space-grotesk",
  "Playfair Display": "playfair-display",
  Lora: "lora",
  "Cormorant Garamond": ["cormorant-garamond", 400, 500, 600, 700],
  "Dancing Script": "dancing-script",
  "Bebas Neue": ["bebas-neue", 400],
  Orbitron: "orbitron",
  "Press Start 2P": ["press-start-2p", 400],
  "JetBrains Mono": "jetbrains-mono",
};

/** What three.js keeps in modules of their own. They are put on `THREE`, where the old scripts had them. */
const THREE_ADDONS = {
  controls: ["OrbitControls", "MapControls", "TrackballControls", "PointerLockControls", "FlyControls", "FirstPersonControls", "TransformControls", "DragControls"],
  geometries: ["RoundedBoxGeometry", "ParametricGeometry", "ConvexGeometry"],
  objects: ["Sky", "Water", "Reflector"],
  environments: ["RoomEnvironment"],
  renderers: ["CSS2DRenderer", "CSS3DRenderer"],
  postprocessing: ["EffectComposer", "RenderPass", "ShaderPass", "UnrealBloomPass", "OutputPass", "FilmPass", "GlitchPass", "BokehPass", "AfterimagePass"],
  shaders: ["FXAAShader", "CopyShader", "RGBShiftShader", "VignetteShader"],
  math: ["SimplexNoise", "ImprovedNoise", "MeshSurfaceSampler"],
  curves: ["CurveExtras"],
};

const MIME = { woff2: "font/woff2", woff: "font/woff", svg: "image/svg+xml", png: "image/png" };

/** A stylesheet with every file it names inside it. Of a font in several formats, the smallest is enough. */
async function selfContained(css, dir) {
  const out = [];
  let at = 0;
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)(\s*format\([^)]*\))?\s*(,?)/g)) {
    out.push(css.slice(at, m.index));
    at = m.index + m[0].length;
    const file = m[1].replace(/[?#].*$/, "");
    const kind = file.slice(file.lastIndexOf(".") + 1);
    if (/^(data:|#)/.test(m[1])) out.push(m[0]);
    else if (/^(ttf|eot|otf|woff)$/.test(kind)) {
      // The comma before it belonged to it.
      if (!m[3]) out.push(out.pop().replace(/,\s*$/, "") || "");
    } else {
      const data = await readFile(join(modules, dir, file));
      out.push(`url(data:${MIME[kind]};base64,${data.toString("base64")})${m[2] ?? ""}${m[3]}`);
    }
  }
  out.push(css.slice(at));
  return out.join("").replace(/\/\*# sourceMappingURL=.*?\*\//g, "").replace(/,(\s*[;}])/g, "$1");
}

/** A script that puts styles where it stands itself, so what comes after them on the page still wins. */
function styleScript(css, from) {
  // One font under several names is in the file once.
  const twice = [];
  const short = css.replace(/url\(data:[^)]{2000,}\)/g, (data) => {
    if (!twice.includes(data)) twice.push(data);
    return `@@${twice.indexOf(data)}@@`;
  });
  return `(function(){var s=document.createElement("style"),c=document.currentScript,d=${JSON.stringify(twice)};s.setAttribute("data-from",${JSON.stringify(from)});s.textContent=${JSON.stringify(short)}.replace(/@@(\\d+)@@/g,function(_,i){return d[i]});if(c&&c.parentNode)c.parentNode.insertBefore(s,c.nextSibling);else document.head.appendChild(s)})();`;
}

async function fontScript(name, spec) {
  const [file, ...weights] = [spec].flat();
  const faces = [];
  const face = async (path, weight, style) => {
    const data = await readFile(join(modules, path)).catch(() => null);
    if (data) faces.push(`@font-face{font-family:"${name}";font-style:${style};font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data.toString("base64")}) format("woff2")}`);
    return !!data;
  };
  for (const style of ["normal", "italic"]) {
    if (weights.length) for (const w of weights) await face(`@fontsource/${file}/files/${file}-latin-${w}-${style}.woff2`, w, style);
    else await face(`@fontsource-variable/${file}/files/${file}-latin-wght-${style}.woff2`, "100 900", style);
  }
  if (!faces.length) throw new Error(`no files of ${name}`);
  return styleScript(faces.join(""), name);
}

/** Packed from their sources, with what a browser lacks left out. */
async function packed(input, output, sources = {}) {
  const { rolldown } = await import("rolldown");
  const log = "const no = () => {}; export const dim = (x) => x; export default { info: no, warn: no, risk: no };";
  const preflight = await text("tailwindcss/src/css/preflight.css");
  const node = {
    fs: `export const readFileSync = () => ${JSON.stringify(preflight)}; export default { readFileSync };`,
    path: `export const join = (...a) => a.join("/"); export default { join };`,
  };
  const absent = /^(node:)?(fs|path|url|module|os|crypto|util|tty|source-map-js)$/;
  const bundle = await rolldown({
    input,
    platform: "browser",
    external: ["react", "three"],
    transform: { define: { "process.env.NODE_ENV": '"production"', "process.env": "{}", __dirname: '""' } },
    plugins: [
      {
        name: "in-a-page",
        resolveId(id) {
          if (id in sources) return `\0${id}`;
          if (/(^|\/)util\/log(\.js)?$/.test(id)) return "\0log";
          return absent.test(id) ? `\0${id.replace("node:", "")}` : undefined;
        },
        load(id) {
          if (id[0] !== "\0") return undefined;
          const name = id.slice(1);
          return sources[name] ?? (name === "log" ? log : (node[name] ?? "export default {}; export const fileURLToPath = undefined, pathToFileURL = undefined, SourceMapConsumer = undefined, SourceMapGenerator = undefined;"));
        },
      },
    ],
    // Only told when something is wrong with the packing itself.
    onLog(level, message) {
      if (level === "warn" && message.code === "UNRESOLVED_IMPORT") console.warn(`[page libraries] ${message.message}`);
    },
  });
  const { output: files } = await bundle.generate({ format: "iife", minify: true, codeSplitting: false, globals: { react: "React", three: "THREE" }, ...output });
  await bundle.close();
  return files[0].code;
}

const PACKED = {
  "tailwind.js": () => packed(join(here, "artifact-tailwind.js"), { name: "__atlasTailwind" }),
  "three-addons.js": async () => {
    const lines = Object.entries(THREE_ADDONS).flatMap(([dir, names]) => names.map((n) => `export * from "three/examples/jsm/${dir}/${n}.js";`));
    lines.push(`export { GUI } from "three/examples/jsm/libs/lil-gui.module.min.js";`, `export { default as Stats } from "three/examples/jsm/libs/stats.module.js";`, `export * as BufferGeometryUtils from "three/examples/jsm/utils/BufferGeometryUtils.js";`);
    const code = await packed("addons", { name: "__threeAddons" }, { addons: lines.join("\n") });
    return `${code}\nObject.assign(THREE,__threeAddons);window.GUI=window.GUI||THREE.GUI;window.lil=window.lil||{GUI:THREE.GUI};window.Stats=window.Stats||THREE.Stats;`;
  },
  "atlas-extras.js": () =>
    packed("extras", { name: "AtlasExtras" }, {
      extras: `export * as zustand from "zustand"; export * as zustandMiddleware from "zustand/middleware"; export * as cva from "class-variance-authority"; export * as nanoid from "nanoid";`,
    }),
  // The browser refuses a database to the frame. This one lasts as long as the page.
  "indexeddb.js": () => packed("db", { name: "__db" }, { db: `import "fake-indexeddb/auto";` }),
  "atlas-shims.js": () => readFile(join(here, "artifact-shims.js"), "utf8"),
};

const join_ = async (parts) => (await Promise.all(parts.map((p) => (typeof p === "string" ? text(p) : p.text)))).join("\n;");
const jobs = {
  ...Object.fromEntries(Object.entries(SCRIPTS).map(([file, parts]) => [file, () => join_(parts)])),
  ...Object.fromEntries(
    Object.entries(STYLES).map(([file, parts]) => [
      file,
      async () => styleScript((await Promise.all(parts.map(async (p) => (typeof p === "string" ? selfContained(await text(p), dirname(p)) : p.text)))).join("\n"), file.replace(/\.js$/, "")),
    ]),
  ),
  ...Object.fromEntries(Object.entries(FONTS).map(([name, spec]) => [`font-${name.toLowerCase().replaceAll(" ", "-")}.js`, () => fontScript(name, spec)])),
  ...PACKED,
};

/** Who made what is in there, as their licences ask. */
async function credits() {
  const names = new Set(["zustand", "class-variance-authority", "nanoid", "tailwindcss", "@tailwindcss/typography"]);
  for (const p of [...Object.values(SCRIPTS), ...Object.values(STYLES)].flat()) if (typeof p === "string") names.add(p.split("/").slice(0, p[0] === "@" ? 2 : 1).join("/"));
  for (const spec of Object.values(FONTS)) names.add(Array.isArray(spec) ? `@fontsource/${spec[0]}` : `@fontsource-variable/${spec}`);
  const lines = await Promise.all(
    [...names].sort().map(async (n) => {
      const p = JSON.parse(await text(`${n}/package.json`).catch(() => "{}"));
      return `${n} ${p.version ?? ""}, ${typeof p.license === "string" ? p.license : "see its page"}, https://www.npmjs.com/package/${n}`;
    }),
  );
  return `The files in this folder are these packages, unchanged or packed for the browser.\nEach is under its own licence.\n\n${lines.join("\n")}\n`;
}

await mkdir(outDir, { recursive: true });
const names = Object.keys(jobs);
const done = await Promise.all(
  names.map(async (file) => {
    try {
      await writeFile(join(outDir, file), await jobs[file]());
      return true;
    } catch (e) {
      console.warn(`[page libraries] ${file} skipped: ${e.message.split("\n")[0]}`);
      return false;
    }
  }),
);
await writeFile(join(outDir, "LICENSES.txt"), await credits());
console.log(`[page libraries] ${done.filter(Boolean).length} of ${names.length} in public/artifact-runtime/`);
