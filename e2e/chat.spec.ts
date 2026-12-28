import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { awake, expect, expectNoErrors, gate, scriptedModel, test } from "./fixtures";

/**
 * Chat, from the message to what it leads to, in the built app.
 *
 * The model is scripted; everything else is the real thing: the screen, the
 * agent loop, the files, the database of the browser and the frame a page runs in.
 */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `call-${name}`, name, arguments: JSON.stringify(args) });
const PAGE = (says: string) =>
  `Here it is.\n\n\`\`\`html path="index.html"\n<!DOCTYPE html>\n<html lang="en">\n<head><title>Counter</title></head>\n<body>\n<h1 id="h">Not yet</h1>\n<script>document.getElementById("h").textContent = "${says}";</script>\n</body>\n</html>\n\`\`\`\n`;

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
async function say(page: Page, words: string) {
  await box(page).fill(words);
  await page.getByRole("button", { name: /^Send/ }).click();
}
/** The reply, not what was said to get it. */
const reply = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

test("an answer arrives, and is still there after the page was loaded again", async ({ page, pageErrors }) => {
  await scriptedModel(page, () => [text("A token is "), text("a piece of text.")]);
  await page.goto("/chat");
  await say(page, "What is a token?");
  await expect(reply(page, "A token is a piece of text.")).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/chat\/[\w-]+$/);
  // It is named after what it is about, in the list and at the top.
  await expect(page.getByRole("link", { name: "A chat with a name" })).toBeVisible();
  await page.reload();
  await expect(reply(page, "A token is a piece of text.")).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveTitle("A chat with a name · LLM Atlas");
  expectNoErrors(pageErrors);
});

test("a question is answered, and what makes something gets what that takes", async ({ page }) => {
  const systems: string[] = [];
  await scriptedModel(page, (asked) => {
    systems.push(asked.system);
    return systems.length === 1 ? [text("With a gap and a flex container.")] : [text(PAGE("It runs"))];
  });
  await page.goto("/chat");
  await say(page, "How do I put space between two buttons?");
  await expect(reply(page, "With a gap")).toBeVisible({ timeout: 20_000 });
  await say(page, "Build a web page that counts clicks");
  await expect(page.frameLocator('iframe[title="Counter"]').getByRole("heading", { name: "It runs" })).toBeVisible({ timeout: 20_000 });
  expect(systems[0]).not.toContain("This turn makes something");
  expect(systems[1]).toContain("This turn makes something");
});

test("a page opens beside the chat, runs, and a second version can be gone back from", async ({ page, pageErrors }) => {
  let n = 0;
  await scriptedModel(page, () => [text(PAGE(["First version", "Second version"][n++] ?? "More"))]);
  await page.goto("/chat");
  await say(page, "Build a web page with a counter");
  const shown = page.frameLocator('iframe[title="Counter"]');
  await expect(shown.getByRole("heading", { name: "First version" })).toBeVisible({ timeout: 20_000 });
  // The source is a card in the answer, not six hundred lines of it.
  await expect(page.getByText("<!DOCTYPE html>")).toHaveCount(0);
  await say(page, "Make the heading say more");
  await expect(shown.getByRole("heading", { name: "Second version" })).toBeVisible({ timeout: 20_000 });
  await button(page, /^Version 2 of 2/).click();
  await page.getByRole("menuitemradio").or(page.getByRole("menuitem")).filter({ hasText: /Version 1|First/ }).first().click();
  await expect(shown.getByRole("heading", { name: "First version" })).toBeVisible();
  expectNoErrors(pageErrors);
});

test("an attached file can be seen, and is read", async ({ page, pageErrors }) => {
  let asked = "";
  await scriptedModel(page, (a) => {
    asked = a.all;
    return [text("It is about seven otters.")];
  });
  await page.goto("/chat");
  await awake(page);
  await page.locator('input[type="file"]').first().setInputFiles({ name: "otters.txt", mimeType: "text/plain", buffer: Buffer.from("Seven otters live in the harbour.") });
  await expect(button(page, "Remove otters.txt")).toBeVisible();
  await say(page, "What is this about?");
  await expect(reply(page, "seven otters")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("main").getByText("otters.txt")).toBeVisible();
  expect(asked).toContain("Seven otters live in the harbour.");
  expectNoErrors(pageErrors);
});

test("Stop keeps what was written, says so, and it can be carried on", async ({ page, pageErrors }) => {
  const asked: string[] = [];
  await scriptedModel(page, async function* (a) {
    asked.push(a.all);
    if (asked.length > 1) return yield text("and this is the end of it.");
    yield text("This is the beginning, ");
    await new Promise((r) => a.gone.addEventListener("abort", r));
  });
  await page.goto("/chat");
  await say(page, "Tell me a story");
  await expect(reply(page, "This is the beginning,")).toBeVisible({ timeout: 20_000 });
  await button(page, "Stop").click();
  await expect(page.getByText("You stopped this reply.")).toBeVisible();
  await button(page, "Carry on").click();
  await expect(reply(page, /This is the beginning,\s*and this is the end of it\./)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("You stopped this reply.")).toHaveCount(0);
  expectNoErrors(pageErrors);
});

test("another try is another version of the answer", async ({ page }) => {
  let n = 0;
  await scriptedModel(page, () => [text(["The first idea.", "The second idea."][n++] ?? "Another.")]);
  await page.goto("/chat");
  await say(page, "Give me an idea");
  await expect(reply(page, "The first idea.")).toBeVisible({ timeout: 20_000 });
  await button(page, "Try again").click();
  await expect(reply(page, "The second idea.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("2/2")).toBeVisible();
  await button(page, "Previous version").click();
  await expect(reply(page, "The first idea.")).toBeVisible();
  // And it is the one on screen after a reload.
  await page.reload();
  await expect(reply(page, "The first idea.")).toBeVisible({ timeout: 20_000 });
});

test("another model can be asked for its opinion of the answer", async ({ page }) => {
  let n = 0;
  await scriptedModel(page, () => [text(n++ ? "I see it differently." : "It is like this.")]);
  await page.goto("/chat");
  await say(page, "How is it?");
  await expect(reply(page, "It is like this.")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("main").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Get a second opinion" }).click();
  // The menu closes after it, and must not take the list with it.
  const who = page.getByPlaceholder("Who should check this answer?");
  await expect(who).toBeFocused();
  await page.waitForTimeout(500);
  await expect(who).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(reply(page, "I see it differently.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/A second opinion from/)).toBeVisible();
});

test("what is written without a connection is sent once there is one", async ({ page, context }) => {
  await scriptedModel(page, () => [text("Here I am.")]);
  await page.goto("/chat");
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEditable();
  await context.setOffline(true);
  await expect(page.getByText(/You are offline/)).toBeVisible();
  await say(page, "Written on a train");
  await expect(page.getByText("Sends when you are back online")).toBeVisible();
  await context.setOffline(false);
  await expect(reply(page, "Here I am.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("region", { name: "Chat" }).getByText("Written on a train")).toBeVisible();
});

test("what is typed while an answer is written waits for its turn", async ({ page, pageErrors }) => {
  const first = gate();
  await scriptedModel(page, async function* (a) {
    if (/second/.test(a.last)) return yield text("This answers the second.");
    yield text("This answers the first.");
    await first.until;
  });
  await page.goto("/chat");
  await say(page, "My first question");
  await expect(reply(page, "This answers the first.")).toBeVisible({ timeout: 20_000 });
  await box(page).fill("My second question");
  await button(page, "Send when it is done").click();
  const line = page.getByRole("list", { name: "Messages waiting to be sent" });
  await expect(line.getByText("My second question")).toBeVisible();
  first.go();
  await expect(reply(page, "This answers the second.")).toBeVisible({ timeout: 20_000 });
  await expect(line).toHaveCount(0);
  expectNoErrors(pageErrors);
});

test("a chat that is left goes on, and says when it is ready", async ({ page, pageErrors }) => {
  const rest = gate();
  await scriptedModel(page, async function* (a) {
    if (/short/.test(a.last)) return yield text("A short answer.");
    yield text("The long answer begins ");
    await rest.until;
    yield text("and ends.");
  });
  await page.goto("/chat");
  await say(page, "Something long");
  await expect(reply(page, "The long answer begins")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "New chat" }).click();
  await say(page, "Something short");
  await expect(reply(page, "A short answer.")).toBeVisible({ timeout: 20_000 });
  rest.go();
  const notice = page.getByRole("status").filter({ hasText: "is ready" });
  await expect(notice).toBeVisible({ timeout: 20_000 });
  await notice.getByRole("button", { name: "Open" }).click();
  await expect(reply(page, "The long answer begins and ends.")).toBeVisible();
  expectNoErrors(pageErrors);
});

test("a plan comes first, and nothing is made before the yes", async ({ page, pageErrors }) => {
  const PLAN = "Goal: a page that counts clicks.\n\n1. Write index.html with a heading and a button that counts.\n2. Give it a calm look that also works on a phone.\n3. Check that every click is counted and that the number starts at zero.\n\nAt the end there is one file, index.html, that runs on its own.";
  await scriptedModel(page, (a) => (a.tools.includes("exit_plan_mode") ? [call("exit_plan_mode", { plan: PLAN })] : [text(PAGE("It runs"))]));
  await page.goto("/chat");
  await button(page, "Add files and more").click();
  await page.getByRole("menuitemcheckbox", { name: /Plan first/ }).click();
  await page.keyboard.press("Escape");
  await say(page, "Build a web page that counts clicks");
  await expect(page.getByText("Give it a calm look that also works on a phone.")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('iframe[title="Counter"]')).toHaveCount(0);
  await button(page, /^Start/).click();
  await expect(page.frameLocator('iframe[title="Counter"]').getByRole("heading", { name: "It runs" })).toBeVisible({ timeout: 20_000 });
  expectNoErrors(pageErrors);
});
