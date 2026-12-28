import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { type Asked, awake, expect, expectNoErrors, scriptedModel, test } from "./fixtures";
import { makePdf } from "./make-pdf";

/**
 * Files that go into a chat, whole. The model here knows only what it is sent,
 * so an answer that is right was found in the file.
 */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
let calls = 0;
const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `d-${++calls}`, name, arguments: JSON.stringify(args) });
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words }).last();
const say = async (page: Page, words: string) => {
  await box(page).fill(words);
  await page.keyboard.press("Enter");
};
const attach = async (page: Page, name: string, mimeType: string, buffer: Buffer) => {
  await awake(page);
  await page.locator('input[type="file"]').first().setInputFiles({ name, mimeType, buffer });
  await expect(page.getByRole("button", { name: `Remove ${name}` })).toBeVisible({ timeout: 30_000 });
};

const BOOK = makePdf(
  Array.from({ length: 100 }, (_, i) =>
    i === 89 ? "The bridge at Orrin was opened by Ada Quill in the autumn of 1931." : i === 49 ? null : `This is page ${i + 1} of the town chronicle. ${`In year ${1800 + i} the council met and it rained for most of the spring. `.repeat(18)}`,
  ),
);

test("page 90 of a 100-page PDF is found, read on from, and still there after a reload", async ({ page, pageErrors }) => {
  const seen: Asked[] = [];
  await scriptedModel(page, function* (a) {
    seen.push(a);
    if (/page 91/.test(a.last)) return yield call("search_documents", { search_query: "page 91" });
    const found = /opened by ([A-Z]\w+ [A-Z]\w+)/.exec(a.all);
    if (/Who opened/.test(a.last)) return yield text(found ? `It was ${found[1]}, on page 90.` : "I could not find that.");
    yield text(/This is page 91/.test(a.all) ? "Page 91 is about the year 1890." : "Nothing.");
  });
  await page.goto("/chat");
  await attach(page, "chronicle.pdf", "application/pdf", BOOK);
  await say(page, "Who opened the bridge at Orrin?");
  await expect(answer(page, "It was Ada Quill, on page 90.")).toBeVisible({ timeout: 30_000 });
  const first = seen.find((a) => /Who opened/.test(a.last))!;
  expect(first.all).toContain('part="page 90"');
  expect(first.tools).toEqual(expect.arrayContaining(["search_documents", "read_document"]));
  // What it needs, not the whole book.
  expect(first.all.length).toBeLessThan(60_000);

  await page.reload();
  // Enter does something once the conversation is back.
  await expect(answer(page, "It was Ada Quill, on page 90.")).toBeVisible();
  await say(page, "And what is on page 91?");
  await expect(answer(page, "Page 91 is about the year 1890.")).toBeVisible({ timeout: 30_000 });
  expectNoErrors(pageErrors);
});

test("a page without words goes along as a picture, to a model that sees", async ({ page, pageErrors }) => {
  const seen: Asked[] = [];
  await scriptedModel(page, (a) => {
    seen.push(a);
    return [text("Two blocks, one orange and one teal.")];
  });
  await page.goto("/chat");
  await attach(page, "chronicle.pdf", "application/pdf", BOOK);
  await say(page, "What is drawn on page 50?");
  await expect(answer(page, "Two blocks")).toBeVisible({ timeout: 30_000 });
  const asked = seen.find((a) => a.last.includes("What is drawn"))!;
  if (asked.tools.includes("look_at_page")) {
    expect(asked.pictures).toBe(1);
    expect(asked.last).toContain("Page 50 of chronicle.pdf");
  } else {
    expect(asked.pictures).toBe(0);
    expect(asked.last).toContain("you cannot see pictures");
  }
  expectNoErrors(pageErrors);
});

test("files not sent yet are still in the message box after a reload, in Chat and in Code", async ({ page, pageErrors }) => {
  await scriptedModel(page, (a) => [text(/Seven otters/.test(a.all) ? "Seven of them." : "No idea.")]);
  await page.goto("/chat");
  await attach(page, "otters.txt", "text/plain", Buffer.from("Seven otters live in the harbour."));
  await box(page).fill("How many?");
  await page.goto("/code");
  await attach(page, "brief.txt", "text/plain", Buffer.from("A page about otters."));
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove brief.txt" })).toBeVisible({ timeout: 20_000 });
  await page.goto("/chat");
  await expect(page.getByRole("button", { name: "Remove otters.txt" })).toBeVisible({ timeout: 20_000 });
  await box(page).press("Enter");
  await expect(answer(page, "Seven of them.")).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(answer(page, "Seven of them.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Remove otters.txt" })).toHaveCount(0);
  expectNoErrors(pageErrors);
});
