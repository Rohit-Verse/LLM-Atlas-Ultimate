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

test("the home page says what can be learned, researched and built, and leads there", async ({ page, pageErrors }) => {
  await page.goto("/");
  const flight = page.getByRole("region", { name: "What Atlas is for" });
  for (const [title, action, href] of [["Learn", "Open the course", "/learn"], ["Research", "Compare answers", "/compare"], ["Develop", "Build in Code", "/code"]]) {
    // With a landscape only one of the three shows at a time, and the chip flies there.
    const chip = flight.getByRole("button", { name: title, exact: true });
    // Without one the chips are gone as soon as the page has found that out.
    await expect(async () => {
      if (await chip.count()) await chip.click({ timeout: 1_000 });
      await expect(flight.getByRole("heading", { name: title, exact: true })).toBeVisible({ timeout: 3_000 });
    }).toPass();
    await expect(flight.getByRole("link", { name: action })).toHaveAttribute("href", href);
  }
  expectNoErrors(pageErrors);
});

test("the stories on the home page can be gone through, and explained in Chat", async ({ page, pageErrors }) => {
  await page.route("**/api/v1/router/chat", (route) => route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"delta","text":"It is about this."}\n\ndata: {"type":"done"}\n\n' }));
  await page.goto("/");
  const next = page.getByRole("button", { name: "Next story" });
  test.skip(!(await next.count()), "no stories have been collected yet");
  const front = page.locator("article[aria-hidden=false] h3");
  const first = await front.innerText();
  await expect(async () => {
    await next.click();
    await expect(front).not.toHaveText(first, { timeout: 1_000 });
  }).toPass();
  await page.getByRole("group", { name: /^Stories/ }).focus();
  await page.keyboard.press("Home");
  const title = await front.innerText();
  await page.getByRole("button", { name: "Explain this story" }).click();
  await expect(page).toHaveURL(/\/chat/, { timeout: 20_000 });
  await expect(page.getByText(title.slice(0, 40)).last()).toBeVisible();
  expectNoErrors(pageErrors);
});
