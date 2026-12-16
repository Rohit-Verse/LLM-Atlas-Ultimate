import { test, expect, expectNoErrors, mockChatStream } from "./fixtures";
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
  for (const path of ["/vault", "/prompt", "/router", "/news", "/hub", "/leaderboard", "/cost"]) {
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

  // The Flow inspector is a bottom sheet below lg, and the pre-selected node
  // opened it over half the canvas on load.
  test("flow does not open the inspector sheet on load", async ({ page, pageErrors }) => {
    await page.goto("/flow");
    await expect(page.getByRole("button", { name: "Run flow" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close inspector" })).toHaveCount(0);
    expectNoErrors(pageErrors);
  });

  // Icon-only controls must still have a name once their text label is hidden.
  test("icon-only buttons on phone have accessible names", async ({ page }) => {
    for (const path of ["/leaderboard", "/learn", "/flow", "/chat"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      const unnamed = await page.evaluate(() =>
        [...document.querySelectorAll("button")]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            if (!r.width || !r.height || b.closest("label")) return false;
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

  // Below lg the compare tray slid in underneath the mobile tab bar, so its
  // Compare button could not be reached.
  test("leaderboard compare tray sits above the tab bar", async ({ page, pageErrors }) => {
    await page.goto("/leaderboard");
    // exact: each row is itself role="button" and its name contains the
    // toggle's, so a substring match would click the row and expand it.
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

  // Top-bar icon buttons were flex-shrunk from 36px to 24px between md and lg.
  test("top bar icon buttons keep their size", async ({ page }) => {
    await page.goto("/cost");
    for (const name of ["What's new", "Toggle theme"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(35);
    }
  });
});

// Store-controlled dialogs have no <DialogTrigger>, and closing one dropped
// keyboard focus on <body>.
test("closing a dialog returns focus to the button that opened it", async ({ page }) => {
  await page.goto("/vault");
  const opener = page.getByRole("button", { name: "Connect OpenRouter key" });
  await opener.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(opener).toBeFocused();
});

// The bell used to list three hardcoded "notifications" under a permanent
// unread dot.
test("the What's new menu links to real pages", async ({ page }) => {
  await page.goto("/leaderboard");
  await page.getByRole("button", { name: "What's new" }).click();
  await expect(page.getByRole("menuitem", { name: /Atlas News/ })).toHaveAttribute("href", "/news");
  await expect(page.getByText(/price drop detected/i)).toHaveCount(0);
});

// "Just answer" in the one-time auto-build consent dialog set the mode to off,
// but the turn resolver read the stale "auto" and ran the message as a build
// (20 tool rounds, $2 ceiling) anyway.
test("declining auto-build answers as plain chat", async ({ page, pageErrors }) => {
  await mockChatStream(page, "Here is a plain answer without a build.");
  await page.goto("/chat");
  await page
    .getByPlaceholder(/Message Atlas/)
    .fill("Build a single-page expense tracker with a chart, then write the README");
  await page.getByRole("button", { name: "Send message" }).click();
  await page.getByRole("button", { name: "Just answer" }).click();
  await expect(page.getByText("Here is a plain answer without a build.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Build mode for this turn/)).toHaveCount(0);
  expectNoErrors(pageErrors);
});

// Landing counters server-rendered "0" until scrolled into view.
test("landing stats render real numbers without JavaScript", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  const html = await page.content();
  expect(html).toMatch(/models charted/);
  // "free to run" is legitimately 0 on a deployment with no operator keys,
  // so check the figures that cannot be: the catalog size and brand count.
  // Each entry is [figure, label, note]; read the figure beside its label.
  const figure = (label: string) =>
    page.getByText(label, { exact: true }).locator("xpath=preceding-sibling::div[1]").innerText();
  expect(Number((await figure("models charted")).replace(/,/g, ""))).toBeGreaterThan(10);
  expect(Number((await figure("brands covered")).replace(/,/g, ""))).toBeGreaterThan(0);
  await context.close();
});
