import AxeBuilder from "@axe-core/playwright";
import { test, expect, expectNoErrors } from "./fixtures";

/**
 * How every page stands on a phone, a tablet and a desktop, dark and light:
 * nothing scrolls sideways, no words are cut without a sign of it, nothing is
 * thrown, and it can be read and used without a mouse or good eyes.
 */
const PAGES = [
  "/",
  "/chat",
  "/code",
  "/models",
  "/models/claude-opus-5-6",
  "/compare",
  "/news",
  "/learn",
  "/learn/what-is-a-token",
  "/projects",
  "/cost",
  "/playground",
  "/prompt",
  "/flow",
  "/bench",
  "/router",
  "/pricing",
  "/login",
  "/register",
  "/chat?settings=models",
  "/chat?settings=computer",
];
const WIDTHS = [375, 768, 1440];

/** Runs in the page. What is cut or sticks out, in words a person can look for. */
function faults(): string[] {
  const out: string[] = [];
  const wide = document.documentElement.scrollWidth - innerWidth;
  const name = (e: Element) => `<${e.tagName.toLowerCase()}> "${(e.textContent ?? "").trim().slice(0, 50)}"`;
  if (wide > 1) {
    const by = [...document.body.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).at(-1);
    out.push(`scrolls sideways by ${wide}px, for instance ${by ? name(by) : "?"}`);
  }
  for (const e of document.body.querySelectorAll<HTMLElement>("*")) {
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
    if (!own || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest("[aria-hidden=true],.sr-only")) continue;
    const s = getComputedStyle(e);
    if (e.scrollWidth <= e.clientWidth + 1 || s.overflowX !== "hidden" || e.clientWidth < 2) continue;
    if (s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none") continue;
    out.push(`cut: ${name(e)}`);
  }
  return out;
}

for (const theme of ["dark", "light"] as const) {
  for (const path of PAGES) {
    test(`${path} stands in ${theme}`, async ({ page, pageErrors }) => {
      test.skip(path === "/pricing" && (await page.request.get(path)).status() === 404, "this build shows no prices");
      await page.addInitScript((t) => {
        // Frames without an address of their own have no storage.
        if (window === top) localStorage.setItem("theme", t);
      }, theme);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const found: string[] = [];
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: width < 500 ? 812 : 900 });
        if (width === WIDTHS[0]) await page.goto(path);
        await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => undefined);
        // What loads is on its way: a page of grey bars is not what is looked at here.
        if (await page.locator("[data-page-scroll]").count()) await page.locator("[data-page-scroll] :is(a, button, input)").first().waitFor({ state: "attached", timeout: 20_000 }).catch(() => undefined);
        await page.waitForTimeout(350);
        for (const f of await page.evaluate(faults)) found.push(`${width}: ${f}`);
        if (process.env.DESIGN_SHOTS) await page.screenshot({ path: `${process.env.DESIGN_SHOTS}/${path.replace(/\W+/g, "_") || "home"}-${theme}-${width}.png` });
        if (width === 768) continue;
        const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).exclude("iframe").analyze();
        for (const v of violations) for (const n of v.nodes.slice(0, 6)) found.push(`${width}: ${v.id} ${n.target.join(" ").slice(0, 90)} ${n.html.slice(0, 110)} ${(n.any[0]?.message ?? "").slice(0, 150)}`);
      }
      expect(found, found.join("\n")).toEqual([]);
      expectNoErrors(pageErrors);
    });
  }
}
