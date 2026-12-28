/**
 * The page a small drawing from an answer runs in.
 *
 * It is code a model wrote, so it gets the artifact sandbox and nothing more:
 * no network, no storage of the app, no way to reach the page around it. What
 * it can do is send three messages, and each is checked where it arrives: how
 * tall it is, that it broke, and a question to put in the message box.
 *
 * Pure.
 */
import { withCsp } from "./artifact-sandbox";
import { frameShims } from "./page-shims";

export const VISUAL_CHANNEL = "atlas-visual";
/** Taller than this, it scrolls within itself. */
const TALLEST = 900;

export interface VisualTheme {
  dark: boolean;
  text: string;
  muted: string;
  line: string;
  surface: string;
  accent: string;
  series: readonly string[];
}

const BASE = `*,*::before,*::after{box-sizing:border-box}
html,body{margin:0}
body{padding:16px;font:14px/1.5 "Mona Sans",Inter,system-ui,sans-serif;color:var(--text);overflow-x:hidden}
button,select,input:not([type=range]):not([type=checkbox]):not([type=radio]){font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line);border-radius:9px;padding:6px 12px}
button{cursor:pointer}
button:hover{border-color:var(--muted)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
input[type=range],input[type=checkbox],input[type=radio]{accent-color:var(--accent)}
@media (prefers-reduced-motion:reduce){*{animation-duration:.01ms!important;transition-duration:.01ms!important}}`;

const css = (t: VisualTheme) => `
:root{color-scheme:${t.dark ? "dark" : "light"};--text:${t.text};--muted:${t.muted};--line:${t.line};--surface:${t.surface};--accent:${t.accent};${t.series.map((c, i) => `--chart-${i + 1}:${c}`).join(";")}}
${BASE}
html,body{background:transparent;height:auto!important;min-height:0!important}
html{overflow:hidden}`;

const SCRIPT = `
(() => {
  const say = (m) => parent.postMessage({ channel: "${VISUAL_CHANNEL}", ...m }, "*");
  window.atlas = { ask: (text) => say({ ask: String(text) }) };
  addEventListener("error", (e) => say({ broke: String(e.message || "Something in it failed") }));
  addEventListener("unhandledrejection", (e) => say({ broke: String((e.reason && e.reason.message) || e.reason) }));
  addEventListener("DOMContentLoaded", () => {
    const page = document.documentElement;
    let said = 0, sized = 0, grew = 0;
    addEventListener("resize", () => { sized = performance.now(); });
    const tell = () => {
      const h = Math.ceil(page.getBoundingClientRect().height);
      if (!h || h === said) return;
      // One that is as tall as its window and a little more would grow with it for ever.
      if (said && h > said && performance.now() - sized < 300) { if (++grew > 2) return; } else grew = 0;
      said = h;
      page.style.overflowY = h > ${TALLEST} ? "auto" : "hidden";
      say({ height: h });
    };
    new ResizeObserver(tell).observe(page);
    tell();
  });
})();`;

export function visualDoc(code: string, origin: string, theme: VisualTheme): string {
  return withCsp(code, origin, `${frameShims()}<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css(theme)}</style><script>${SCRIPT}</script>`);
}

/** Its colours, for a drawing that is kept as a page of its own: there it follows the reader's own light or dark. */
const KEPT = {
  light: { text: "#1b1c1f", muted: "#5d6169", line: "#dcdde1", surface: "#ffffff", accent: "#b85a1b", series: ["#00897B", "#B4690E", "#4A63C9", "#A8457A"] },
  dark: { text: "#f1f1f3", muted: "#a3a6ae", line: "#33353b", surface: "#1d1e22", accent: "#e08a4c", series: ["#2BA59F", "#C98325", "#6C8FE8", "#C96A9B"] },
};

/**
 * A drawing as a whole page, to keep as a file. It has no conversation around
 * it any more, so a button that asks something does nothing instead of failing.
 */
export function visualPage(code: string, title: string): string {
  const vars = (t: (typeof KEPT)["light"]) => `--text:${t.text};--muted:${t.muted};--line:${t.line};--surface:${t.surface};--accent:${t.accent};${t.series.map((c, i) => `--chart-${i + 1}:${c}`).join(";")}`;
  const head = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"))}</title>
<style>
:root{color-scheme:light dark;${vars(KEPT.light)}}
@media (prefers-color-scheme:dark){:root{${vars(KEPT.dark)}}}
${BASE}
body{max-width:760px;margin:0 auto;background:Canvas}
</style>
<script>window.atlas = { ask() {} };</script>`;
  return `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body>\n${bodyOf(code)}\n</body>\n</html>\n`;
}

/** What goes inside the page: a model sometimes writes a whole document where a fragment was asked for. */
function bodyOf(code: string): string {
  if (!/<(html|body|head)[\s>]/i.test(code)) return code.trim();
  const styles = [...code.matchAll(/<head[^>]*>([\s\S]*?)<\/head>/gi)].flatMap((m) => m[1].match(/<(style|script)[\s\S]*?<\/\1>/gi) ?? []);
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(code)?.[1] ?? code.replace(/<head[\s\S]*?<\/head>|<\/?(html|body|!doctype)[^>]*>/gi, "");
  return [...styles, body.trim()].join("\n");
}

export type VisualMessage = { height: number } | { broke: string } | { ask: string };

const LONGEST_QUESTION = 600;

/** What a drawing said, or null when it is not one of the three things it may say. */
export function readVisualMessage(data: unknown): VisualMessage | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.channel !== VISUAL_CHANNEL) return null;
  if (typeof m.height === "number" && Number.isFinite(m.height) && m.height > 0) return { height: Math.min(TALLEST, Math.max(40, m.height)) };
  if (typeof m.broke === "string") return { broke: m.broke.slice(0, 300) };
  if (typeof m.ask === "string" && m.ask.trim()) return { ask: m.ask.trim().slice(0, LONGEST_QUESTION) };
  return null;
}
