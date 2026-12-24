import { test, expect, expectNoErrors } from "./fixtures";

/** The core journeys a user takes. Those of Chat are in chat.spec.ts. */

test("models: the search narrows the list", async ({ page, pageErrors }) => {
  await page.goto("/models");
  const compareButtons = page.getByRole("button", { name: "Add to compare" });
  await expect(compareButtons.first()).toBeVisible();
  const before = await compareButtons.count();
  await page.getByLabel("Find a model").fill("llama");
  await expect.poll(async () => page.getByRole("list", { name: "Models" }).innerText()).not.toMatch(/Claude/);
  expect(await compareButtons.count()).toBeLessThanOrEqual(before);
  expect(await compareButtons.count()).toBeGreaterThan(0);
  await page.getByLabel("Find a model").fill("zzzz-no-such-model");
  await expect.poll(() => compareButtons.count()).toBe(0);
  expectNoErrors(pageErrors);
});

test("models: the map answers to the keyboard, and a model has its own page", async ({ page, pageErrors }) => {
  await page.goto("/models");
  const map = page.getByRole("group", { name: /^Map of \d+ rated models/ });
  await map.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(/\/models\/.+/);
  await expect(page.getByRole("complementary", { name: "Facts" })).toContainText("Score, number");
  await page.getByRole("link", { name: "Models", exact: true }).last().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Models");
  expectNoErrors(pageErrors);
});

test("learn: search finds a lesson and opens it", async ({ page, pageErrors }) => {
  await page.goto("/learn");
  await page.getByLabel("Search lessons").fill("token");
  await page.getByRole("link", { name: /What is a token\?/ }).first().click();
  await expect(page).toHaveURL(/\/learn\/what-is-a-token/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What is a token?");
  expectNoErrors(pageErrors);
});

test("cost: the calculator renders model rows", async ({ page, pageErrors }) => {
  await page.goto("/cost");
  await page.getByRole("button", { name: "Coding helper" }).click();
  await expect(page.getByLabel("Tokens in, each time").first()).toHaveValue("12,000");
  await expect(page.getByRole("list", { name: "Cost of a month with each model" }).getByRole("listitem").nth(3)).toBeVisible();
  expectNoErrors(pageErrors);
});

test("the search opens from the menu", async ({ page, pageErrors }) => {
  await page.goto("/models");
  await page.getByRole("button", { name: /^Search/ }).click();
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
