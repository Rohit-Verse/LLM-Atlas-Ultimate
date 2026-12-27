import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { OPEN_ENTITLEMENTS } from "../lib/billing/entitlements";
import { type Asked, expect, expectNoErrors, scriptedModel, test } from "./fixtures";

/** Research, from the plan to an answer with numbered sources. The web is scripted like the model. */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words }).last();

async function web(page: Page) {
  const read: string[] = [];
  // Where plans are sold, it is part of one.
  await page.route("**/api/v1/billing/entitlements", (r) => r.fulfill({ json: OPEN_ENTITLEMENTS }));
  await page.route("**/api/v1/search", async (r) => {
    const { query } = r.request().postDataJSON() as { query: string };
    const id = /height/.test(query) ? "height" : /lift/.test(query) ? "lift" : "builder";
    await r.fulfill({ json: { sources: [{ title: `The tower: ${id}`, url: `https://example.org/${id}`, snippet: "A page about the tower." }] } });
  });
  await page.route("**/api/v1/fetch", async (r) => {
    const { url } = r.request().postDataJSON() as { url: string };
    read.push(url);
    const content = url.endsWith("height") ? "The tower is 214 metres tall." : url.endsWith("lift") ? "The lift of the tower takes 40 seconds." : "The tower was built by Ada Quill.";
    await r.fulfill({ json: { url, title: "The tower", content } });
  });
  return read;
}

test("research shows its questions first, takes a change to them, reads the pages and writes with sources", async ({ page, pageErrors }) => {
  const read = await web(page);
  const wrote: Asked[] = [];
  await scriptedModel(page, (a) => {
    if (a.system.startsWith("You plan research")) return [text("1. How tall is the tower? | tower height\n2. Who built the tower? | tower builder")];
    if (a.system.startsWith("You check research")) return [text("DONE")];
    wrote.push(a);
    const number = (words: RegExp) => /\[(\d+)\]/.exec(a.all.split(words)[0].split("\n\n").at(-1) ?? "")?.[1];
    return [text(`It is 214 metres tall [${number(/214 metres/)}]. The lift takes 40 seconds [${number(/40 seconds/)}].`)];
  });
  await page.goto("/chat");
  await box(page).fill("/research");
  await page.getByRole("option", { name: /^\/research/ }).click();
  await box(page).fill("Tell me about the tower");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Who built the tower?").first()).toBeVisible({ timeout: 20_000 });
  expect(read).toEqual([]);
  const pane = page.getByRole("tabpanel", { name: "Plan", exact: true });
  await pane.getByRole("button", { name: /^Edit/ }).click();
  const plan = pane.getByRole("textbox");
  await plan.fill((await plan.inputValue()).replace("Who built the tower?", "How fast is the lift?"));
  await page.getByRole("button", { name: /^Start(?!,)/ }).filter({ visible: true }).click();

  await expect(answer(page, "214 metres tall")).toBeVisible({ timeout: 30_000 });
  await expect(answer(page, "The lift takes 40 seconds")).toBeVisible();
  expect(read.sort()).toEqual(["https://example.org/height", "https://example.org/lift"]);
  expect(wrote[0].system).toContain("2. How fast is the lift?");
  await expect(page.getByRole("button", { name: /source/i }).first()).toBeVisible();
  // The plan stays to be read, with what was found out ticked off.
  await expect(pane.getByLabel("Done")).toHaveCount(2);
  await expect(pane.getByText("How fast is the lift?")).toBeVisible();
  // One piece of research, not every message from now on.
  await expect(page.getByRole("button", { name: "Turn research off" })).toHaveCount(0);

  // What it did is still there after a reload.
  await page.reload();
  await expect(answer(page, "214 metres tall")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/read 2 pages/i).first()).toBeVisible();
  expectNoErrors(pageErrors);
});
