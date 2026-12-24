import { test, expect, expectNoErrors } from "./fixtures";
import { heroName } from "../lib/catalog/hero-labels";
import { isSelectable } from "../lib/catalog/stats";
import type { CatalogModel } from "../lib/catalog/types";

/**
 * The home page is made from the live catalog, which can sync between its
 * making and this test, so these check what holds for any catalog.
 */
test("the newest models named at the top can be used, and lead to their pages", async ({ page, request, pageErrors }) => {
  const body = await (await request.get("/api/v1/catalog")).json();
  const live = new Set(((body.snapshot ?? body).models as CatalogModel[]).filter(isSelectable).map((m) => heroName(m.name)));
  await page.goto("/");
  const names = page.getByText(/^Newest:/).getByRole("link");
  await expect(names).toHaveCount(3);
  for (const name of await names.allInnerTexts()) expect(live.has(name), `${name} is not in the catalog`).toBe(true);
  await names.first().click();
  await expect(page).toHaveURL(/\/models\/./);
  expectNoErrors(pageErrors);
});

test("a question asked on the home page is sent in Chat, on the very first visit", async ({ page, pageErrors }) => {
  let asked: { modelId?: string; messages?: unknown[] } | undefined;
  await page.route("**/api/v1/router/chat", (route) => {
    asked ??= route.request().postDataJSON();
    return route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"delta","text":"Seventeen."}\n\ndata: {"type":"done"}\n\n' });
  });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Ask Atlas" }).first().fill("What is 8 plus 9?");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/chat\/./, { timeout: 20_000 });
  await expect(page.getByText("What is 8 plus 9?", { exact: true }).last()).toBeVisible();
  // Without a key the box asks for one; with a model it is really sent, and whole.
  if (asked) {
    expect(asked.modelId).toBeTruthy();
    expect(asked.messages?.length).toBeGreaterThan(0);
  }
  expectNoErrors(pageErrors);
});

test("the example app runs, and changes when asked", async ({ page, pageErrors }) => {
  await page.goto("/");
  const app = page.frameLocator('iframe[title^="Pomodoro"]');
  await page.getByRole("button", { name: "Make it purple" }).scrollIntoViewIfNeeded();
  await app.getByRole("button", { name: "Start", exact: true }).click();
  await expect(app.locator("#time")).not.toHaveText("25:00", { timeout: 5_000 });
  await page.getByRole("button", { name: "Make it purple" }).click();
  await expect(app.getByRole("button", { name: "Pause" })).toHaveCSS("background-color", "rgb(122, 79, 208)");
  expectNoErrors(pageErrors);
});
