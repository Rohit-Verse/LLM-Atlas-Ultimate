import { test, expect, expectNoErrors } from "./fixtures";

/** The core journeys a user takes. Those of Chat are in chat.spec.ts. */

test("leaderboard search narrows the model list", async ({ page, pageErrors }) => {
  await page.goto("/leaderboard");
  const compareButtons = page.getByRole("button", { name: "Add to compare" });
  await expect(compareButtons.first()).toBeVisible();
  const before = await compareButtons.count();
  await page.getByPlaceholder("Search models…").fill("llama");
  await expect.poll(() => compareButtons.count()).toBeLessThan(before);
  expect(await compareButtons.count()).toBeGreaterThan(0);
  await page.getByPlaceholder("Search models…").fill("zzzz-no-such-model");
  await expect.poll(() => compareButtons.count()).toBe(0);
  expectNoErrors(pageErrors);
});

test("learn: search finds a lesson and opens it", async ({ page, pageErrors }) => {
  await page.goto("/learn");
  await page.getByLabel("Search lessons").fill("token");
  await page.getByRole("button", { name: /What is a token\?/ }).first().click();
  await expect(page.getByText(/token/i).first()).toBeVisible();
  expectNoErrors(pageErrors);
});

test("cost: the calculator renders model rows", async ({ page, pageErrors }) => {
  await page.goto("/cost");
  await expect(page.getByRole("button", { name: "Remove" }).first()).toBeVisible();
  expectNoErrors(pageErrors);
});

test("command palette opens from the top bar", async ({ page, pageErrors }) => {
  await page.goto("/leaderboard");
  await page.getByRole("button", { name: /Search or jump to/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  expectNoErrors(pageErrors);
});

test("landing page links into the workspace", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Open the Workspace" }).first().click();
  await expect(page).toHaveURL(/\/chat/);
});
