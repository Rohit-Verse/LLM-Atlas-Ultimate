import type { Page } from "@playwright/test";
import { expect, expectNoErrors, scriptedModel, test } from "./fixtures";

/** What keeps Atlas quick, where a change elsewhere could undo it without anybody noticing. */

test("public pages come ready, and without the model list in them", async ({ request }) => {
  for (const path of ["/", "/chat", "/code", "/models", "/compare", "/news", "/learn", "/learn/attention", "/projects", "/cost", "/playground", "/flow", "/bench", "/prompt", "/router"]) {
    const res = await request.get(path);
    // A page that asks the server each time has no such header.
    expect(res.headers()["x-nextjs-cache"], path).toBeTruthy();
    expect((await res.body()).length, path).toBeLessThan(300_000);
  }
});

test("the conditions in an address are there on a page that is built ahead", async ({ page, pageErrors }) => {
  await page.goto("/models?access=free");
  await expect(page.getByRole("button", { name: "Free here" })).toHaveAttribute("aria-pressed", "true");
  await page.goto("/playground?prompt=Say%20hello%20to%20the%20hills");
  await expect(page.getByText("Say hello to the hills")).toBeVisible();
  await page.goto("/news?a=some-story");
  await expect(page).toHaveURL(/\/news\/some-story/);
  expectNoErrors(pageErrors);
});

test("what is typed before the page is awake is kept", async ({ page, pageErrors }) => {
  // The scripts come late, as on a slow line; the box is there at once.
  await page.route("**/_next/static/chunks/**", async (r) => {
    await new Promise((done) => setTimeout(done, 1_200));
    await r.continue();
  });
  await page.goto("/chat", { waitUntil: "commit" });
  const box = page.locator("main textarea").first();
  await box.fill("Written while it was loading");
  await expect(page.getByRole("button", { name: /^Send/ })).toBeVisible({ timeout: 20_000 });
  await expect(box).toHaveValue("Written while it was loading");
  expectNoErrors(pageErrors);
});

test("pages still work when the model list cannot be fetched", async ({ page }) => {
  await page.route("**/api/v1/catalog/*", (r) => r.abort());
  await page.goto("/models");
  const free = page.getByRole("button", { name: "Free here" });
  // Only once React has taken the page over does pressing it do anything.
  await expect(async () => {
    await free.click();
    await expect(free).toHaveAttribute("aria-pressed", "true", { timeout: 500 });
  }).toPass();
});

test("a long conversation opens at its end and then has all of it", async ({ page, pageErrors }) => {
  await scriptedModel(page, (asked) => [{ type: "delta", text: `Answer to ${asked.last.match(/number \d+/)?.[0]}.\n\n\`\`\`js\nconst a = 1;\n\`\`\`` }]);
  await page.goto("/chat");
  const box = page.locator("main textarea").first();
  for (let n = 1; n <= 5; n++) {
    await box.fill(`This is number ${n}`);
    await box.press("Enter");
    await expect(page.getByText(`Answer to number ${n}.`)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Stop/ })).toHaveCount(0);
  }
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByText("Answer to number 5.")).toBeInViewport();
  await expect(page.locator("main").getByText(/^Answer to number \d\.$/)).toHaveCount(5);
  await expect(page.getByText("Answer to number 5.")).toBeInViewport();
  await expect(page.locator("main .hljs-keyword").last()).toBeVisible();
  expectNoErrors(pageErrors);
});

test("an address that does not exist says so, without a fault", async ({ page, pageErrors }) => {
  for (const [path, says] of [["/models/nothing-here", "This page is not on the map"], ["/learn/nothing-here", "This page is not on the map"], ["/news/nothing-here", "This story is no longer here"]]) {
    await page.goto(path);
    await expect(page.getByText(says)).toBeVisible();
    await page.waitForTimeout(400);
  }
  expectNoErrors(pageErrors);
});

// It used to be thrown away and drawn anew when the computer was set to another
// theme than Atlas: a grey page in between, and the words were gone.
const slowLine = (page: Page) =>
  page.route("**/api/v1/catalog/*", async (route) => {
    await new Promise((r) => setTimeout(r, 3_000));
    await route.continue().catch(() => {});
  });

for (const colorScheme of ["light", "dark"] as const) {
  test(`on a slow line the page stays, with what was typed in it (${colorScheme} computer)`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await slowLine(page);
    await page.goto("/chat", { waitUntil: "commit" });
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("Written before the models came");
    await box.evaluate((el) => void ((window as unknown as { first: Element }).first = el));
    // Awake: only then does the button to send take the place of the one to talk.
    await expect(page.getByRole("button", { name: /^Send/ })).toBeVisible({ timeout: 20_000 });
    await expect(box).toHaveValue("Written before the models came");
    expect(await box.evaluate((el) => (window as unknown as { first: Element }).first === el)).toBe(true);
  });
}

test("a message sent before the page is awake is answered, once", async ({ page, pageErrors }) => {
  await slowLine(page);
  const asked: string[] = [];
  await scriptedModel(page, function* (a) {
    asked.push(a.last);
    yield { type: "delta", text: "Good that you asked early." };
  });
  await page.goto("/chat", { waitUntil: "commit" });
  await page.getByRole("textbox", { name: "Message" }).fill("Asked at once");
  await page.keyboard.press("Enter");
  await expect(page.locator(".prose-atlas").filter({ hasText: "Good that you asked early." })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
  expect(asked.filter((a) => a.includes("Asked at once"))).toHaveLength(1);
  expectNoErrors(pageErrors);
});

test("what is searched and pressed before the page is awake is done", async ({ page, pageErrors }) => {
  await slowLine(page);
  await page.goto("/models", { waitUntil: "commit" });
  await page.getByLabel("Find a model").fill("llama");
  await page.getByRole("button", { name: "Free here" }).click();
  await expect(page.getByRole("button", { name: "Free here" })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await expect(page.getByLabel("Find a model")).toHaveValue("llama");
  await expect.poll(() => page.getByRole("list", { name: "Models" }).innerText()).not.toMatch(/Claude/);
  expectNoErrors(pageErrors);
});
