/**
 * The libraries and fonts a page can use although it runs without a network.
 *
 * The frame a page runs in reaches no address but Atlas's own (see
 * `artifact-sandbox.ts`), and nearly every page a model writes loads something
 * from a CDN. All of that used to fail, and the model was then sent back to
 * mend a page that had nothing wrong with it. The well-known libraries are
 * served from here instead (`scripts/vendor-artifact-runtime.mjs`), and this
 * says which address or `import` means which of them.
 */

export interface PageLibrary {
  /** What people call it. Missing where nobody needs to be told. */
  title?: string;
  /** Its names on npm and the CDNs, lower case. */
  names: readonly string[];
  /** Its file, by the path that was asked for within the package. */
  script?: string | ((path: string) => string);
  /** The same for its stylesheet. This is a script too: it puts the styles in place. */
  style?: string | ((path: string) => string);
  /** What it is called on `window`, by the path within the package. */
  global?: string | ((path: string) => string);
  /** By name: what has to be there before it. */
  needs?: readonly string[];
}

const THREE_ADDON = /examples\/|addons\//;
const HLJS: Record<string, string> = { github: "github", "github-dark": "github-dark", "github-dark-dimmed": "github-dark", default: "default", "atom-one-light": "github", vs: "github", xcode: "github" };

export const LIBRARIES: readonly PageLibrary[] = [
  { title: "React", names: ["react"], script: "react.js", global: "React" },
  { names: ["react-dom"], script: "react-dom.js", global: "ReactDOM", needs: ["react"] },
  { title: "React Router", names: ["react-router-dom", "react-router"], script: "react-router-dom.js", global: "ReactRouterDOM", needs: ["react-dom"] },
  { title: "Recharts", names: ["recharts"], script: "recharts.js", global: "Recharts", needs: ["react-dom"] },
  { title: "Framer Motion", names: ["framer-motion", "motion"], script: "framer-motion.js", global: "Motion", needs: ["react-dom"] },
  { title: "Lucide icons", names: ["lucide-react"], script: "lucide-react.js", global: "LucideReact", needs: ["next"] },
  { names: ["react-icons", "@heroicons/react"], script: "atlas-shims.js", global: "AtlasShims.icons", needs: ["lucide-react"] },
  { title: "Zustand", names: ["zustand"], script: "atlas-extras.js", global: (p) => (p.startsWith("middleware") ? "AtlasExtras.zustandMiddleware" : "AtlasExtras.zustand"), needs: ["react"] },
  { names: ["class-variance-authority"], script: "atlas-extras.js", global: "AtlasExtras.cva", needs: ["react"] },
  { names: ["nanoid"], script: "atlas-extras.js", global: "AtlasExtras.nanoid", needs: ["react"] },
  { names: ["clsx", "classnames"], script: "atlas-shims.js", global: "AtlasShims.clsx", needs: ["react"] },
  { names: ["tailwind-merge"], script: "atlas-shims.js", global: "AtlasShims.twMerge", needs: ["react"] },
  { names: ["uuid"], script: "atlas-shims.js", global: "AtlasShims.uuid", needs: ["react"] },
  {
    names: ["next"],
    script: "atlas-shims.js",
    global: (p) => `AtlasShims.${({ link: "nextLink", image: "nextImage", navigation: "nextNavigation", router: "nextRouter", head: "nextHead", script: "nextScript", dynamic: "nextDynamic" } as Record<string, string>)[p] ?? (p.startsWith("font/") ? "nextFont" : "next")}`,
    needs: ["react"],
  },
  { title: "Vue", names: ["vue"], script: "vue.js", global: "Vue" },
  { title: "Alpine.js", names: ["alpinejs", "alpine", "alpinejs/alpine"], script: "alpine.js", global: "Alpine" },
  { title: "jQuery", names: ["jquery"], script: "jquery.js", global: "jQuery" },
  { title: "Tailwind", names: ["tailwindcss"], script: "tailwind.js", style: "tailwind.js", global: "tailwind" },
  { names: ["@tailwindcss/browser"], script: "tailwind4.js" },
  { title: "Bootstrap", names: ["bootstrap", "twitter-bootstrap"], script: "bootstrap.js", style: "bootstrap-css.js", global: "bootstrap" },
  { title: "Chart.js", names: ["chart.js", "chartjs"], script: "chart.js", global: "Chart" },
  { title: "D3", names: ["d3"], script: "d3.js", global: "d3" },
  { title: "ECharts", names: ["echarts"], script: "echarts.js", global: "echarts" },
  { title: "Three.js with its controls and effects", names: ["three", "three.js"], script: (p) => (THREE_ADDON.test(p) ? "three-addons.js" : "three.js"), global: "THREE" },
  { title: "p5.js", names: ["p5", "p5.js"], script: "p5.js", global: "p5" },
  { title: "Matter.js", names: ["matter-js"], script: "matter.js", global: "Matter" },
  { title: "Tone.js", names: ["tone"], script: "tone.js", global: "Tone" },
  { title: "anime.js", names: ["animejs", "anime"], script: "anime.js", global: "anime" },
  { title: "canvas-confetti", names: ["canvas-confetti"], script: "confetti.js", global: "confetti" },
  { title: "AOS", names: ["aos"], script: "aos.js", style: "aos-css.js", global: "AOS" },
  { title: "Swiper", names: ["swiper"], script: "swiper.js", style: "swiper-css.js", global: "Swiper" },
  { title: "SortableJS", names: ["sortablejs", "sortable"], script: "sortable.js", global: "Sortable" },
  { title: "Font Awesome", names: ["font-awesome", "@fortawesome/fontawesome-free", "fontawesome"], script: "font-awesome.js", style: "font-awesome.js" },
  { names: ["lucide", "lucide-static"], script: "lucide.js", global: "lucide" },
  { title: "Bootstrap Icons", names: ["bootstrap-icons"], style: "bootstrap-icons.js" },
  { title: "Material Icons", names: ["material-icons", "material-design-icons", "material-symbols"], style: "material-icons.js" },
  { names: ["normalize.css", "normalize", "modern-normalize"], style: "normalize.js" },
  { title: "lodash", names: ["lodash", "lodash.js", "lodash-es", "underscore"], script: "lodash.js", global: (p) => (p ? `_.${p}` : "_") },
  { title: "Day.js", names: ["dayjs"], script: "dayjs.js", global: (p) => (p.startsWith("plugin/") ? `dayjs_plugin_${p.slice(7)}` : "dayjs") },
  { title: "Moment", names: ["moment", "moment.js"], script: "moment.js", global: "moment" },
  { title: "date-fns", names: ["date-fns"], script: "date-fns.js", global: (p) => (p && p !== "locale" ? `dateFns.${p}` : "dateFns") },
  { title: "math.js", names: ["mathjs"], script: "mathjs.js", global: "math" },
  { title: "Papa Parse", names: ["papaparse"], script: "papaparse.js", global: "Papa" },
  { title: "SheetJS", names: ["xlsx"], script: "xlsx.js", global: "XLSX" },
  { title: "Marked", names: ["marked"], script: "marked.js", global: "marked" },
  { title: "DOMPurify", names: ["dompurify"], script: "dompurify.js", global: "DOMPurify" },
  {
    title: "highlight.js",
    names: ["highlight.js", "@highlightjs/cdn-assets", "highlightjs/cdn-release", "highlightjs"],
    script: "highlight.js",
    style: (p) => `hljs-${HLJS[/([\w-]+?)(?:\.min)?(?:\.css)?$/.exec(p)?.[1] ?? ""] ?? (/light|day|docco|idea/.test(p) ? "github" : "atom-one-dark")}.js`,
    global: "hljs",
  },
  { title: "html2canvas", names: ["html2canvas"], script: "html2canvas.js", global: "html2canvas" },
  { title: "jsPDF", names: ["jspdf"], script: "jspdf.js", global: "jspdf" },
  { title: "QR codes", names: ["qrcodejs", "qrcodejs2", "davidshimjs/qrcodejs"], script: "qrcodejs.js", global: "QRCode" },
  { names: ["qrcode"], script: "qrcode.js", global: "QRCode" },
  { names: ["indexeddb"], script: "indexeddb.js" },
];

const BY_NAME = new Map(LIBRARIES.flatMap((l) => l.names.map((n) => [n, l] as const)));

/** What a model is told it can load. */
export const LIBRARY_TITLES = LIBRARIES.flatMap((l) => (l.title ? [l.title] : []));

// ── Addresses ───────────────────────────────────────────────────────────────

export interface Wanted {
  /** The package, lower case. */
  name: string;
  /** What of it, "" for the package itself. */
  path: string;
  version: string;
}

/** Hosts that serve npm by name. */
const NPM = /^https?:\/\/(?:cdn\.jsdelivr\.net\/npm|(?:www\.)?unpkg\.com|esm\.sh|esm\.run|cdn\.skypack\.dev|(?:ga\.)?jspm\.(?:io|dev)\/npm:?|cdn\.jsdelivr\.net\/gh)\/?((?:@[^/@?#]+\/)?[^/@?#]+)(?:@([^/?#]*))?(?:\/([^?#]*))?/i;
/** Hosts with a folder for each version. */
const FOLDERS = [/^https?:\/\/[^/]+\/ajax\/libs\/([^/]+)\/([^/]+)\/([^?#]*)/i, /^https?:\/\/[^/]+\.bootstrapcdn\.com\/(?:twitter-)?([^/]+)\/([^/]+)\/([^?#]*)/i, /^https?:\/\/cdn\.staticfile\.(?:org|net)\/([^/]+)\/([^/]+)\/([^?#]*)/i];
/** Libraries at home. */
const OWN: readonly (readonly [RegExp, string])[] = [
  [/^https?:\/\/cdn\.tailwindcss\.com/i, "tailwindcss"],
  [/^https?:\/\/code\.jquery\.com\/jquery-\d/i, "jquery"],
  [/^https?:\/\/(?:\w+\.)?d3js\.org\/d3\b/i, "d3"],
  [/^https?:\/\/(?:use|kit|pro)\.fontawesome\.com\//i, "font-awesome"],
  [/^https?:\/\/(?:www\.)?threejs\.org\/build\//i, "three"],
];

export const isRemote = (url: string) => /^(https?:)?\/\//i.test(url);

/** The package an address leads to, whether it is one of ours or not. */
export function packageAt(address: string): Wanted | null {
  const url = address.trim().replace(/^\/\//, "https://");
  for (const [at, name] of OWN) if (at.test(url)) return { name, version: "", path: url.replace(/^https?:\/\/[^/]+\/?/, "") };
  for (const at of FOLDERS) {
    const m = at.exec(url);
    if (m) return { name: m[1].toLowerCase(), version: m[2], path: m[3] };
  }
  // On GitHub a library goes by its owner as well.
  const onGithub = /^https?:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+\/[^/@?#]+)(?:@([^/?#]*))?(?:\/([^?#]*))?/i.exec(url);
  const m = onGithub ?? NPM.exec(url);
  return m && { name: m[1].toLowerCase(), version: m[2] ?? "", path: m[3] ?? "" };
}

/** The package an `import` names: its own name, or an address. */
export function packageOf(spec: string): Wanted | null {
  if (isRemote(spec)) return packageAt(spec);
  const m = /^((?:@[^/]+\/)?[^/@]+)(?:@([^/]*))?(?:\/(.*))?$/.exec(spec.replace(/^npm:/, ""));
  return m && { name: m[1].toLowerCase(), version: m[2] ?? "", path: m[3] ?? "" };
}

const pick = (of: string | ((path: string) => string) | undefined, path: string) => (typeof of === "function" ? of(path) : of);

/** Its file, when it is one of ours. */
export function libraryFile(want: Wanted, kind: "script" | "style"): string | null {
  return pick(BY_NAME.get(want.name)?.[kind], want.path) ?? null;
}

/** Where an `import` of it is to be found on `window`. */
export function libraryGlobal(want: Wanted): string | null {
  // An address names a file of the package, which is the package itself.
  const path = want.path.replace(/^(dist|build|lib|esm|umd|es|\+esm)(\/.*)?$/, "").replace(/\.m?js$/, "");
  return pick(BY_NAME.get(want.name)?.global, path) ?? null;
}

/** The files of these packages and of all they need, in the order they have to load. */
export function libraryFiles(wanted: Iterable<Wanted>): string[] {
  const out: string[] = [];
  const add = (want: Wanted) => {
    const lib = BY_NAME.get(want.name);
    if (!lib) return;
    for (const name of lib.needs ?? []) add({ name, path: "", version: "" });
    // The addons of three.js are put on top of it.
    if (want.path && typeof lib.script === "function") add({ ...want, path: "" });
    const file = pick(lib.script, want.path);
    if (file && !out.includes(file)) out.push(file);
  };
  for (const w of wanted) add(w);
  return out;
}

export const scriptTag = (origin: string, file: string) => `<script src="${origin}/artifact-runtime/${file}"></script>`;

// ── Used without being asked for ────────────────────────────────────────────

/** Names that mean one library and nothing else, in the code of a page. */
const TELLING = ["react", "react-dom", "recharts", "chart.js", "d3", "three", "mathjs", "papaparse", "echarts", "canvas-confetti", "lucide"];

/**
 * Libraries a script uses that nothing on the page loads.
 *
 * Models take some of them for granted. Never one whose name the page gives to
 * something of its own: a second `Chart` would break a page that was fine.
 */
export function takenForGranted(code: string): Wanted[] {
  const used = TELLING.filter((name) => {
    const global = BY_NAME.get(name)!.global as string;
    return new RegExp(`(?<![\\w$.])${global}\\s*[.(]|=\\s*${global}\\s*;`).test(code) && !new RegExp(`(?:class|function|const|let|var|import)\\s+(?:\\*\\s+as\\s+)?${global}\\b`).test(code);
  });
  // Every browser has a database, and the frame refuses it.
  if (/\bindexedDB\b/.test(code)) used.push("indexeddb");
  return used.map((name) => ({ name, path: "", version: "" }));
}

/** Class attributes in HTML or JSX, in any of the quoting styles models use. */
const CLASS_ATTR = /\bclass(?:Name)?\s*=\s*(?:"[^"]*"|'[^']*'|\{`[^`]*`\}|\{"[^"]*"\})/g;

/** A Tailwind class: a keyword of its own, one with a variant before it, or one of the `name-value` families. */
const TAILWIND_UTILITY =
  /\b(?:flex|grid|hidden|block|inline-flex|inline-block|container|sr-only|antialiased|uppercase|italic|underline|truncate|(?:sm|md|lg|xl|2xl|hover|focus|active|dark|group-hover|motion-safe|motion-reduce):[a-z0-9/[\].#%_-]+|(?:bg|text|border|rounded|shadow|font|leading|tracking|opacity|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|h|min-w|min-h|max-w|max-h|gap|space-x|space-y|justify|items|self|order|col-span|row-span|grid-cols|z|inset|top|left|right|bottom|translate-x|translate-y|rotate|scale|duration|ease|delay|transition|ring|outline|divide|backdrop|object|overflow|cursor|from|via|to)-[a-z0-9/[\].#%_-]+)\b/g;

/**
 * Whether something is written in Tailwind.
 *
 * It takes three different utilities, inside class attributes. Tailwind resets
 * margins, lists and headings, so loading it into a page with styles of its own
 * would break them, and one `class="block"` is not worth that risk.
 */
export function usesTailwind(code: string): boolean {
  const hits = new Set<string>();
  for (const [attr] of code.matchAll(CLASS_ATTR)) {
    for (const [name] of attr.matchAll(TAILWIND_UTILITY)) {
      hits.add(name);
      if (hits.size >= 3) return true;
    }
  }
  return false;
}

// ── Fonts ───────────────────────────────────────────────────────────────────

/** Where web fonts come from. */
const FONT_HOST = /^(?:https?:)?\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|api\.fontshare\.com|rsms\.me|fonts\.bunny\.net)/i;

/** The fonts that are here. The others fall back to what the page names next. */
export const FONTS = ["Inter", "Roboto", "Poppins", "Montserrat", "Outfit", "DM Sans", "Plus Jakarta Sans", "Space Grotesk", "Playfair Display", "Lora", "Cormorant Garamond", "Dancing Script", "Bebas Neue", "Orbitron", "Press Start 2P", "JetBrains Mono"] as const;

const fontFile = (family: string) => {
  const at = FONTS.find((f) => f.toLowerCase() === family.toLowerCase().trim());
  return at ? `font-${at.toLowerCase().replaceAll(" ", "-")}.js` : null;
};

/** The files for an address of web fonts. Null when it is not one. */
export function fontFiles(address: string): string[] | null {
  if (!FONT_HOST.test(address)) return null;
  const out = new Set<string>();
  const query = address.replaceAll("&amp;", "&").split("?")[1] ?? "";
  for (const [, list] of query.matchAll(/(?:^|&)family=([^&#]*)/g)) {
    for (const one of decodeURIComponent(list.replaceAll("+", " ")).split("|")) {
      const family = one.split(":")[0];
      const file = /^material (icons|symbols)/i.test(family) ? "material-icons.js" : fontFile(family);
      if (file) out.add(file);
    }
  }
  if (/rsms\.me\/inter/i.test(address)) out.add("font-inter.js");
  return [...out];
}

/** The font behind `next/font/google` or `@fontsource/…`, by the name it is imported under. */
export const fontNamed = (name: string) => fontFile(name.replace(/^@fontsource(-variable)?\//, "").replace(/\/.*$/, "").replaceAll(/[_-]/g, " "));

/** For the instructions of a model that writes pages. */
export const WHAT_LOADS = `These libraries load by a script tag with their usual CDN address or by \`import\`: ${LIBRARY_TITLES.join(", ")}. So do these fonts from Google Fonts: ${FONTS.join(", ")}. Nothing else comes from the web: other packages (gsap, axios, styled-components) and addresses are not there, fetch() works only for files of the project, and a picture from the web is replaced by a drawn one.`;
