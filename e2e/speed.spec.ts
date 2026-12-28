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
