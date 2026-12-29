import { test, expect, expectNoErrors } from "./fixtures";
import type { Page } from "@playwright/test";

/**
 * Regression tests for defects found in the December 2026 end-to-end pass.
 * Each test names the defect it pins; if one fails, that defect is back.
 */

const PHONE = { width: 375, height: 812 };
const TABLET = { width: 820, height: 900 };

/** True when the element is the topmost thing under its own centre point. */
async function isClickable(page: Page, selector: ReturnType<Page["getByRole"]>) {
  return selector.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
}

test.describe("phone layout", () => {
  test.use({ viewport: PHONE });

  // Responsive grids with no base `grid-cols-*` sized their implicit column to
  // the content's min-width, pushing whole pages wider than the screen.
  for (const path of ["/", "/prompt", "/router", "/news", "/models", "/cost", "/chat", "/flow", "/bench", "/playground"]) {
    test(`${path} does not scroll sideways at 375px`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      const scrolled = await page.evaluate(() => {
        window.scrollTo(400, window.scrollY);
        const x = window.scrollX;
        window.scrollTo(0, window.scrollY);
        return x;
      });
      expect(scrolled).toBe(0);
    });
  }

  // What a step is made of opens over the canvas on a phone, so not by itself.
  test("flow opens no step on load", async ({ page, pageErrors }) => {
    await page.goto("/flow");
    await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expectNoErrors(pageErrors);
  });

  // Icon-only controls must still have a name once their text label is hidden.
  test("icon-only buttons on phone have accessible names", async ({ page }) => {
    for (const path of ["/", "/models", "/learn", "/flow", "/chat"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      const unnamed = await page.evaluate(() =>
        [...document.querySelectorAll("button")]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            // What is not in sight has no innerText, whatever it says.
            if (!r.width || !r.height || b.closest("label") || !b.checkVisibility({ visibilityProperty: true })) return false;
            return !b.innerText.trim() && !b.getAttribute("aria-label") && !b.title &&
              !b.getAttribute("aria-labelledby") && !b.querySelector(".sr-only");
          })
          .map((b) => b.outerHTML.slice(0, 120)),
      );
      expect(unnamed, `${path}\n${unnamed.join("\n")}`).toEqual([]);
    }
  });
});

test.describe("tablet layout", () => {
  test.use({ viewport: TABLET });

  // The compare tray used to slide in underneath the bar at the bottom, so its
  // Compare button could not be reached.
  test("the tray of models to compare can be reached", async ({ page, pageErrors }) => {
    await page.goto("/models");
    const toggles = page.getByRole("button", { name: "Add to compare", exact: true });
    await toggles.nth(0).click();
    await toggles.nth(1).click();
    // Toggle state is announced, not only coloured.
    await expect(toggles.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect(toggles.nth(2)).toHaveAttribute("aria-pressed", "false");

    const compare = page.getByRole("button", { name: "Compare", exact: true });
    await expect(compare).toBeVisible();
    await expect.poll(() => isClickable(page, compare)).toBe(true);
    await compare.click();
    await expect(page).toHaveURL(/\/compare\?models=/);
    expectNoErrors(pageErrors);
  });
});

// Store-controlled dialogs have no <DialogTrigger>, and closing one dropped
// keyboard focus on <body>.
test("closing a dialog returns focus to the button that opened it", async ({ page }) => {
  await page.goto("/models?settings=keys");
  const opener = page.getByRole("button", { name: /key for OpenRouter/ });
  await opener.click();
  const keys = page.getByRole("dialog", { name: /key/i });
  await expect(keys).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(keys).toBeHidden();
  await expect(opener).toBeFocused();
});

// The home page once hid its content until a script had run.
test("the home page can be read without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^(Start with a question|Start free)/ })).toBeVisible();
  for (const name of ["Learn", "Research", "Develop"]) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Atlas" })).toBeVisible();
  await context.close();
});
