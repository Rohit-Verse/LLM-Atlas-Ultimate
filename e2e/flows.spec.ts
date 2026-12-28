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

// The test server has the list Atlas comes with, which has no scores: there is
// no map then, and no empty one either. The map itself: components/models/model-map.test.tsx.
test("models: a model has its own page, also before anything is rated", async ({ page, pageErrors }) => {
  await page.goto("/models");
  await expect(page.getByRole("group", { name: /^Map of/ })).toHaveCount(0);
  await page.getByRole("list", { name: "Models" }).getByRole("link").nth(3).click();
  await expect(page).toHaveURL(/\/models\/.+/);
  await expect(page.getByRole("complementary", { name: "Facts" })).toBeVisible();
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

test("the home page leads into Atlas", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Open Atlas" }).click();
  await expect(page).toHaveURL(/\/chat/);
});

// Nor has it a key for any provider, as a new deployment has none.
test("models: where a key is all that is missing, the page asks for it", async ({ page, pageErrors }) => {
  await page.goto("/models");
  await page.getByRole("list", { name: "Models" }).getByRole("link", { name: "GPT-5.5", exact: true }).click();
  await expect(page.getByText("Needs your own key")).toBeVisible();
  await expect(page.getByText("Cannot run here")).toHaveCount(0);
  await page.getByRole("button", { name: "Connect a key to use it" }).click();
  await expect(page.getByRole("dialog", { name: /^Add your .+ key$/ })).toBeVisible();
  expectNoErrors(pageErrors);
});
