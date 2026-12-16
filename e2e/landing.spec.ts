import { test, expect, expectNoErrors } from "./fixtures";
import { brandDepth, heroName } from "../lib/catalog/hero-labels";
import { isSelectable } from "../lib/catalog/stats";
import type { CatalogModel } from "../lib/catalog/types";

/**
 * The landing page reads live catalog data in two places: the model names in
 * the hero constellation, and the per-brand chart in Coverage. The page is ISR
 * and the catalog can sync between its render and this test's API read, so
 * these check invariants that survive a sync, not exact snapshots.
 */

async function catalog(request: import("@playwright/test").APIRequestContext): Promise<CatalogModel[]> {
  const res = await request.get("/api/v1/catalog");
  expect(res.ok()).toBe(true);
  const body = await res.json();
  return (body.snapshot ?? body).models as CatalogModel[];
}

/** The `labels` prop the server handed the hero, read from the RSC payload. */
function heroLabelsFromHtml(html: string): string[] {
  const flat = html.replace(/\\"/g, '"');
  const match = flat.match(/"labels":\[((?:"[^"]*",?)+)\]/);
  if (!match) return [];
  return JSON.parse(`[${match[1]}]`) as string[];
}

test("hero constellation names live, selectable models", async ({ page, request, pageErrors }) => {
  const models = await catalog(request);
  const live = new Set(models.filter(isSelectable).map((m) => heroName(m.name).toLowerCase()));

  await page.goto("/");
  const labels = heroLabelsFromHtml(await page.content());

  expect(labels.length).toBeGreaterThanOrEqual(6);
  expect(labels.length).toBeLessThanOrEqual(10);
  expect(new Set(labels.map((l) => l.toLowerCase())).size).toBe(labels.length);
  for (const label of labels) {
    expect(live.has(label.toLowerCase()), `${label} is not a live catalog model`).toBe(true);
    expect(label).not.toMatch(/\((batch|tee|free)\)$/i);
  }
  expectNoErrors(pageErrors);
});

test("coverage charts brands by depth and discloses the rest", async ({ page, request, pageErrors }) => {
  const depth = brandDepth(await catalog(request));
  await page.goto("/");

  const chart = page.getByRole("list", { name: "Models per brand" });
  await chart.scrollIntoViewIfNeeded();
  const rows = chart.getByRole("listitem");
  await expect(rows).toHaveCount(Math.min(14, depth.length));
  await expect(rows.first()).toContainText(depth[0].name);

  if (depth.length > 14) {
    const more = page.locator("details", { hasText: `${depth.length - 14} more brands` });
    await more.locator("summary").click();
    await expect(more).toHaveAttribute("open", "");
    await expect(more.locator("p")).toBeVisible();
    await expect(more.locator("p")).toContainText(depth[depth.length - 1].name);
  }
  expectNoErrors(pageErrors);
});
