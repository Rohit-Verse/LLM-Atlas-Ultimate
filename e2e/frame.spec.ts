import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { expect, expectNoErrors, gate, scriptedModel, test } from "./fixtures";

/** The window every page is in: its menu, search, settings, and Ask Atlas beside it. */

const menu = (page: Page) => page.getByRole("navigation", { name: "Atlas" });

test("every page shares one protected document, so moving on stops nothing", async ({ page, pageErrors }) => {
  await page.goto("/chat");
  await page.evaluate(() => ((window as unknown as { mark: number }).mark = 1));
  for (const to of ["Models", "News", "Learn", "Code"]) {
    await menu(page).getByRole("link", { name: to, exact: true }).click();
    await expect(page, to).toHaveURL(new RegExp(`/${to.toLowerCase()}`));
    expect(await page.evaluate(() => [window.crossOriginIsolated, (window as unknown as { mark?: number }).mark]), to).toEqual([true, 1]);
  }
  expectNoErrors(pageErrors);
});

test("Ctrl+K finds a model, a page and a part of the settings, by the keyboard alone", async ({ page, pageErrors }) => {
  await page.goto("/news");
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", { name: "Search" });
  await box.fill("cost");
  await expect(page.getByRole("option", { name: /^Ask Atlas/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/cost/);

  await page.keyboard.press("Control+k");
  await box.fill("shortcuts");
  await page.getByRole("option", { name: /Shortcuts/ }).last().click();
  await expect(page.getByRole("tab", { name: "Shortcuts" })).toHaveAttribute("aria-selected", "true");
  expectNoErrors(pageErrors);
});

test("every part of the settings opens", async ({ page, pageErrors }) => {
  await page.goto("/models?settings=general");
  const tabs = page.getByRole("dialog").getByRole("tab");
  await expect(tabs).toHaveCount(10);
  for (const tab of await tabs.all()) {
    await tab.click();
    const name = (await tab.innerText()).trim();
    await expect(page.getByRole("tabpanel", { name })).toBeVisible();
    await expect(page.getByRole("tabpanel").getByRole("status", { name: "Loading" })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  expectNoErrors(pageErrors);
});

const text = (t: string): WireEvent => ({ type: "delta", text: t });
const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words });

test("a task in Code works on while other pages are visited, and says when it is done", async ({ page, pageErrors }) => {
  const rest = gate();
  await scriptedModel(page, async function* () {
    yield text("I am looking at the project ");
    await rest.until;
    yield text("and that is all there is to do.");
  });
  await page.goto("/code");
  await page.getByRole("textbox").first().fill("Say hello");
  await page.keyboard.press("Enter");
  await expect(answer(page, "I am looking at the project")).toBeVisible({ timeout: 40_000 });

  const working = page.getByRole("region", { name: "Working now" });
  for (const to of ["Models", "News"]) {
    await menu(page).getByRole("link", { name: to, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${to.toLowerCase()}`));
    await expect(working.getByRole("link")).toContainText("Working on the code");
  }
  await menu(page).getByRole("link", { name: "Chat", exact: true }).click();
  await expect(page).toHaveURL(/\/chat/);
  rest.go();
  const notice = page.getByRole("status").filter({ hasText: "has finished its work" });
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await notice.getByRole("button", { name: "Open" }).click();
  await expect(answer(page, "and that is all there is to do.")).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/code\/.+task=/);
  expectNoErrors(pageErrors);
});

test("Ask Atlas knows the page it stands beside, and what is said is an ordinary chat", async ({ page, pageErrors }) => {
  const systems: string[] = [];
  await scriptedModel(page, (a) => {
    systems.push(a.system);
    return [text("It is about tokens.")];
  });
  await page.goto("/learn");
  await page.keyboard.press("Control+j");
  const panel = page.getByRole("complementary", { name: "Ask Atlas" });
  await panel.getByRole("textbox", { name: "Message" }).fill("What is this page?");
  await page.keyboard.press("Enter");
  await expect(answer(page, "It is about tokens.")).toBeVisible({ timeout: 20_000 });
  expect(systems[0]).toContain("(/learn)");
  expect(systems[0]).toMatch(/<page>\n[\s\S]{40,}<\/page>/);

  // It goes on beside the next page, and as a full chat.
  await menu(page).getByRole("link", { name: "News", exact: true }).click();
  await expect(page).toHaveURL(/\/news/);
  await expect(panel.getByText("It is about tokens.")).toBeVisible();
  await panel.getByRole("button", { name: "Open as a full chat" }).click();
  await expect(page).toHaveURL(/\/chat\/[\w-]+$/);
  await expect(answer(page, "It is about tokens.")).toBeVisible();
  await expect(panel).toBeHidden();
  expectNoErrors(pageErrors);
});

test("without a connection a page that cannot open leaves the one that is open", async ({ page, context }) => {
  const rest = gate();
  await scriptedModel(page, async function* () {
    yield text("The first half, ");
    await rest.until;
    yield text("and the second.");
  });
  await page.goto("/chat");
  await page.evaluate(() => void ((window as unknown as { same: boolean }).same = true));
  await page.getByRole("textbox", { name: "Message" }).fill("Tell me something");
  await page.keyboard.press("Enter");
  await expect(page.getByText("The first half,")).toBeVisible({ timeout: 20_000 });
  await context.setOffline(true);
  await menu(page).getByRole("link", { name: "News", exact: true }).click();
  await expect(page.getByText(/You are offline, so that page cannot open yet/)).toBeVisible();
  await expect(page.getByText("The first half,")).toBeVisible();
  // Back again, and nothing was lost on the way: the same document goes on.
  await Promise.all([page.waitForResponse((r) => r.url().includes("_rsc=")), context.setOffline(false)]);
  await page.waitForTimeout(500);
  await menu(page).getByRole("link", { name: "News", exact: true }).click();
  await expect(page).toHaveURL(/\/news$/);
  expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same)).toBe(true);
  rest.go();
});

test("a task asked for without a connection waits in the box", async ({ page, context }) => {
  await page.goto("/code");
  const box = page.getByRole("textbox").first();
  await expect(box).toBeEditable();
  await context.setOffline(true);
  await expect(page.getByText(/You are offline/)).toBeVisible();
  await box.fill("Make a clock");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("Make a clock");
  await expect(page).toHaveURL(/\/code$/);
});
