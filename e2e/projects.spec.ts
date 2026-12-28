import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { expect, expectNoErrors, gate, scriptedModel, test, type Asked } from "./fixtures";

/** One project for Chat and Code, and a chat that goes on in Code. */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `call-${name}`, name, arguments: JSON.stringify(args) });
const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words });
const PAGE = `Here it is.\n\n\`\`\`html path="index.html"\n<!DOCTYPE html>\n<html lang="en">\n<head><title>Bakery</title></head>\n<body><h1>Rye and Stone</h1></body>\n</html>\n\`\`\`\n`;

test("a project shapes a chat answer and a coding task alike", async ({ page, pageErrors }) => {
  const asked: Asked[] = [];
  await scriptedModel(page, (a) => {
    asked.push(a);
    return [text(asked.length === 1 ? "It costs 4.80 euros." : "There is nothing to change.")];
  });
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByRole("dialog").getByRole("textbox").fill("Bakery");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Bakery", level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("main header")).toHaveCount(1);

  await page.getByRole("textbox", { name: "Instructions" }).fill("Prices are in euros.");
  await page.getByLabel("Files to add").setInputFiles({ name: "prices.md", mimeType: "text/markdown", buffer: Buffer.from("Rye loaf: 4.80") });
  await expect(page.getByText("prices.md")).toBeVisible();

  const box = page.getByRole("textbox", { name: "Message in Bakery" });
  await box.fill("What does a rye loaf cost?");
  await page.keyboard.press("Enter");
  await expect(answer(page, "It costs 4.80 euros.")).toBeVisible({ timeout: 30_000 });
  await page.goBack();

  await page.getByRole("button", { name: "Code", exact: true }).click();
  await box.fill("Check the code");
  await page.keyboard.press("Enter");
  await expect(answer(page, "There is nothing to change.")).toBeVisible({ timeout: 60_000 });

  for (const a of asked.slice(0, 2)) {
    expect(a.system).toContain("Prices are in euros.");
    expect(a.system).toContain("Rye loaf: 4.80");
  }
  await page.goBack();
  await expect(page.getByRole("region", { name: "Chats and coding tasks" }).getByRole("link")).toHaveCount(2);
  expectNoErrors(pageErrors);
});

test("what is to be remembered in a project stays in it, and a reply says what it went by", async ({ page, pageErrors }) => {
  const asked: Asked[] = [];
  await scriptedModel(page, (a) => {
    asked.push(a);
    return [text(/When/.test(a.last) ? "At seven." : "Noted.")];
  });
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  await page.getByRole("dialog").getByRole("textbox").fill("Bakery");
  await page.keyboard.press("Enter");
  await page.getByLabel("Files to add").setInputFiles({ name: "prices.md", mimeType: "text/markdown", buffer: Buffer.from("Rye loaf: 4.80") });
  await expect(page.getByText("prices.md")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("textbox", { name: "Message in Bakery" }).fill("Remember that the shop opens at seven");
  await page.keyboard.press("Enter");
  await expect(answer(page, "Noted.")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("textbox", { name: "Message", exact: true }).fill("When does the shop open?");
  await page.keyboard.press("Enter");
  await expect(answer(page, "At seven.")).toBeVisible({ timeout: 20_000 });
  expect(asked.at(-1)!.system).toContain("the shop opens at seven");
  await page.getByRole("button", { name: "Used 1 memory and prices.md" }).last().click();
  await expect(page.getByText("Remembered in Bakery").last()).toBeVisible();
  await page.getByRole("link", { name: "Open the project" }).last().click();
  await expect(page.getByRole("heading", { name: "Bakery", level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("the shop opens at seven").first()).toBeVisible();

  // Another chat knows nothing of it.
  await page.goto("/chat");
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("When does it open?");
  await page.keyboard.press("Enter");
  await expect(answer(page, "At seven.")).toBeVisible({ timeout: 20_000 });
  expect(asked.at(-1)!.system).not.toContain("the shop opens at seven");
  await expect(page.getByRole("button", { name: /^Used/ })).toHaveCount(0);
  expectNoErrors(pageErrors);
});

test("a chat goes on in Code with its files and its page, and is told how it ended", async ({ page, pageErrors }) => {
  const rest = gate();
  const inCode: Asked[] = [];
  let talked = "";
  await scriptedModel(page, async function* (a) {
    if (!a.tools.includes("write_file") || !a.all.includes("handed_over_from_chat")) {
      talked = a.all;
      yield text(a.all.includes("Coding task") ? "You added a menu." : PAGE);
      return;
    }
    inCode.push(a);
    if (inCode.length === 1) yield call("write_file", { path: "menu.html", content: "<h1>Menu</h1>" });
    else {
      await rest.until;
      yield text("The menu has its own page now.");
    }
  });
  await page.goto("/chat");
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: "menu.txt", mimeType: "text/plain", buffer: Buffer.from("Rye 4.80") },
    { name: "hours.txt", mimeType: "text/plain", buffer: Buffer.from("Closed on Mondays") },
  ]);
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Build a web page for my bakery");
  await page.getByRole("button", { name: /^Send/ }).click();
  await expect(page.frameLocator('iframe[title="Bakery"]').getByRole("heading", { name: "Rye and Stone" })).toBeVisible({ timeout: 20_000 });

  await box.fill("/code");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Continue in Code" });
  for (const name of ["index.html", "menu.txt", "hours.txt"]) await expect(dialog.getByRole("list")).toContainText(name);
  await dialog.getByRole("textbox").fill("Give the menu its own page");
  await dialog.getByRole("button", { name: "Start" }).click();
  await expect(page).toHaveURL(/\/code\/.+/, { timeout: 30_000 });
  await expect.poll(() => inCode.length, { timeout: 40_000 }).toBeGreaterThan(1);
  expect(inCode[0].last).toContain("Person: Build a web page for my bakery");
  for (const name of ["index.html", "menu.txt", "hours.txt"]) expect(inCode[0].all).toContain(name);

  // Back goes to the chat at once, and it knows that the work goes on.
  await page.goBack();
  await expect(page).toHaveURL(/\/chat\/.+/);
  await expect(page.getByRole("button", { name: /Working on it in Code/ })).toBeVisible({ timeout: 20_000 });
  rest.go();
  const card = page.getByRole("button", { name: /Finished in Code/ });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText("menu.html");
  await expect(answer(page, "The menu has its own page now.")).toBeVisible();

  // And the other way.
  await card.click();
  await expect(page).toHaveURL(/\/code\/.+task=/, { timeout: 20_000 });
  await page.locator("main header").getByRole("button").filter({ hasText: "A chat with a name" }).first().click();
  await page.getByRole("menuitem", { name: "Discuss in Chat" }).click();
  await expect(page).toHaveURL(/\/chat/, { timeout: 20_000 });
  await box.fill("What did you do?");
  await page.getByRole("button", { name: /^Send/ }).click();
  await expect(answer(page, "You added a menu.")).toBeVisible({ timeout: 20_000 });
  expect(talked).toContain("+<h1>Menu</h1>");
  expectNoErrors(pageErrors);
});
