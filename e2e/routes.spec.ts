import { test, expect, expectNoErrors } from "./fixtures";

/**
 * Every page in the app renders, answers 200 and throws nothing in the browser.
 * The cheapest test that catches the most breakage: a bad import, a server
 * component that throws, a hydration error, an effect that crashes.
 */
const PAGES: { path: string; heading?: RegExp }[] = [
  { path: "/", heading: /^Every AI model, on one map$/ },
  { path: "/models", heading: /^Models$/ },
  { path: "/news", heading: /News/ },
  { path: "/learn", heading: /Learn/ },
  { path: "/cost", heading: /Cost/ },
  { path: "/router", heading: /^API$/ },
  { path: "/compare", heading: /Compare/ },
  { path: "/playground", heading: /Playground/ },
  { path: "/bench", heading: /Bench/ },
  { path: "/prompt", heading: /Prompt/ },
  { path: "/datasets", heading: /Datasets/ },
  { path: "/notebooks", heading: /Notebooks/ },
  { path: "/login" },
  { path: "/register" },
  { path: "/chat" },
  { path: "/code" },
  { path: "/flow", heading: /^Flow$/ },
];

for (const { path, heading } of PAGES) {
  test(`${path} renders without errors`, async ({ page, pageErrors }) => {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    if (heading) await expect(page.getByRole("heading", { level: 1 }).first()).toHaveText(heading);
    // Let effects and lazy chunks run before judging the console. Bounded,
    // because some pages never go network-idle by design: /code boots a
    // WebContainer that holds a connection to stackblitz.com open.
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
    expectNoErrors(pageErrors);
  });
}

test("/admin does not exist on a deployment without accounts", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).not.toHaveURL(/\/admin/);
});

test("/pricing is off unless the deployment sells plans", async ({ page }) => {
  const res = await page.goto("/pricing");
  expect(res?.status()).toBe(404);
});

test("old addresses lead to where their pages went", async ({ page, pageErrors }) => {
  for (const [from, to] of [["/leaderboard", "/models"], ["/hub", "/models"], ["/leaderboard?access=free", "/models?access=free"]]) {
    await page.goto(from);
    await expect(page, from).toHaveURL(new RegExp(to.replace("?", "\\?") + "$"));
  }
  await page.goto("/vault");
  await expect(page.getByRole("dialog").getByRole("tab", { name: "Models and keys" })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/models$/);
  await page.goto("/docs");
  await expect(page.getByRole("complementary", { name: "Ask Atlas" })).toBeVisible();
  expectNoErrors(pageErrors);
});
