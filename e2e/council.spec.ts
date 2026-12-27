import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { OPEN_ENTITLEMENTS } from "../lib/billing/entitlements";
import { type Asked, expect, expectNoErrors, scriptedModel, test } from "./fixtures";

/** One question to three models, and one answer that is written from theirs. */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });

test("a council hears three models, writes one answer, and keeps what each said", async ({ page, pageErrors }) => {
  await page.route("**/api/v1/billing/entitlements", (r) => r.fulfill({ json: OPEN_ENTITLEMENTS }));
  let n = 0;
  const merged: Asked[] = [];
  const plain: Asked[] = [];
  await scriptedModel(page, (a) => {
    if (a.last.includes("have each answered my last message")) {
      merged.push(a);
      return [text("Tuesday it is, before nine.")];
    }
    if (a.last.includes("And after that?")) return [text("Then Wednesday.")];
    plain.push(a);
    return [text(["Go on Tuesday.", "Go before nine.", "Go on Friday."][n++ % 3])];
  });
  await page.goto("/chat");
  await box(page).fill("/council");
  await page.getByRole("option", { name: /^\/council/ }).click();
  await box(page).fill("When is the market quiet?");
  await page.keyboard.press("Enter");

  await expect(page.locator(".prose-atlas").filter({ hasText: "Tuesday it is, before nine." })).toBeVisible({ timeout: 30_000 });
  expect(plain).toHaveLength(3);
  // Each by itself, and with nothing to reach for.
  expect(plain.every((a) => a.tools.length === 0)).toBe(true);
  for (const said of ["Go on Tuesday.", "Go before nine.", "Go on Friday."]) expect(merged[0].last).toContain(said);

  const council = page.getByRole("region", { name: "What each model said" });
  await expect(council.getByText("From the answers of 3 models")).toBeVisible();
  await council.getByRole("button").first().click();
  await expect(council.getByText(/^Go /)).toBeVisible();

  // Only that question.
  await expect(page.getByRole("button", { name: "Ask one model only" })).toHaveCount(0);
  await box(page).fill("And after that?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".prose-atlas").filter({ hasText: "Then Wednesday." })).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(council.getByText("From the answers of 3 models")).toBeVisible({ timeout: 20_000 });
  expectNoErrors(pageErrors);
});
