// Tailwind 3 for pages that run in Atlas's sandbox, in place of
// https://cdn.tailwindcss.com, which is on another address and so cannot load.
//
// It is the real compiler from `node_modules`, packed for the browser by
// scripts/vendor-artifact-runtime.mjs. Tailwind 4 has a browser build of its
// own and it was tried first: it ignores `tailwind.config`, which nearly every
// generated page sets its colours and fonts in, and no longer knows
// `bg-opacity-50`, so a dimmed background came out solid black.
import postcss from "postcss";
import typography from "@tailwindcss/typography";
import processTailwindFeatures from "tailwindcss/src/processTailwindFeatures";
import resolveConfig from "tailwindcss/src/public/resolve-config";
import colors from "tailwindcss/src/public/colors";
import defaultTheme from "tailwindcss/src/public/default-theme";
import plugin from "tailwindcss/src/public/create-plugin";

const SHEETS = 'style[type="text/tailwindcss"]';
const out = document.createElement("style");
const seen = new Set();
const read = new WeakSet();
let context = null;
let config = {};
let sheets = "";
let due = false;
let last = 0;
let shown = 0;

window.tailwind = {
  colors,
  defaultTheme,
  plugin,
  resolveConfig,
  get config() {
    return config;
  },
  set config(next) {
    config = next ?? {};
    context = null;
    later();
  },
};

/** The page's own Tailwind styles, without the lines that ask for Tailwind itself. */
const own = () =>
  Array.from(document.querySelectorAll(SHEETS), (s) => s.textContent)
    .join("\n")
    .replace(/@tailwind\s+\w+\s*;?|@import\s+["']tailwindcss[^;]*;?/g, "");

/** What is new on the page since the last time: class names, scripts, styles of its own. */
function news() {
  let more = false;
  for (const el of document.querySelectorAll("[class]")) {
    for (const name of el.classList) {
      if (seen.has(name)) continue;
      seen.add(name);
      more = true;
    }
  }
  // A class that only a script knows is ready before it is used. The libraries
  // of the sandbox itself are not read: they are large, and none of them styles.
  let text = "";
  for (const s of document.scripts) {
    if (read.has(s) || s.src || s.dataset.atlasRuntime) continue;
    read.add(s);
    text += s.textContent + "\n";
  }
  const now = own();
  if (now !== sheets) context = null;
  sheets = now;
  return more || text || !context ? text : null;
}

async function build() {
  const text = news();
  due = false;
  if (text === null && out.isConnected) return;
  const run = ++last;
  try {
    const compile = processTailwindFeatures(({ createContext }) => () => {
      const changed = [{ content: text ?? "", extension: "html" }];
      if (context) context.changedContent = changed;
      else context = createContext(resolveConfig({ ...config, content: [], plugins: [typography, ...(config.plugins ?? [])].filter(Boolean) }), changed);
      context.candidates = seen;
      return context;
    });
    const done = await postcss([compile]).process(`@tailwind base;@tailwind components;@tailwind utilities;${sheets}`, { from: undefined });
    // A later one can be ready first.
    if (run < shown) return;
    shown = run;
    out.textContent = done.css;
  } catch (e) {
    context = null;
    console.warn("Tailwind: " + e.message);
  }
  if (!out.isConnected) document.head.append(out);
}

/** Once a frame at most, and also while the page is not on screen, where there are no frames. */
function later() {
  if (due) return;
  due = true;
  if (document.hidden) setTimeout(build, 16);
  else requestAnimationFrame(build);
}

new MutationObserver((list) => {
  if (list.some((m) => m.target !== out && !(m.addedNodes.length === 1 && m.addedNodes[0] === out))) later();
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"], characterData: true });
later();

