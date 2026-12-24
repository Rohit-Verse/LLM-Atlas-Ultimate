import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { expect, expectNoErrors, scriptedModel, test, type Asked } from "./fixtures";

/**
 * Atlas uses what it makes. A page has an error that only shows when it is
 * used, and a button that does nothing. Both have to come back to the model,
 * and it has to be able to find and mend them with the browser alone.
 */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
let calls = 0;
const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `call-${++calls}`, name, arguments: JSON.stringify(args) });
const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words });

const HTML = `<!DOCTYPE html>
<html lang="en">
<head><title>Shopping list</title></head>
<body>
<h1>Shopping list</h1>
<label>Item <input id="item"></label>
<button id="add">Add</button>
<button id="clear">Clear</button>
<ul id="list"></ul>
<script src="app.js"></script>
</body>
</html>`;
const WRONG = "add.onclick = () => {\n  const li = document.createElement(\"li\");\n  li.textContent = item.vale.trim();\n  list.append(li);\n};";
const RIGHT = `${WRONG.replace("vale", "value")}\nclear.onclick = () => list.replaceChildren();`;

/** Finds both faults by using the page, and mends them. It goes by what it is told and by nothing else. */
function* usesIt(step: number, a: Asked, mend: WireEvent, seen: string[]): Generator<WireEvent> {
  seen.push(a.last);
  if (step === 0) yield call("browser_open", {});
  else if (step === 1) yield call("browser_act", { action: "type", target: "Item", text: "Bread" });
  else if (step === 2) yield call("browser_act", { action: "click", target: "Add" });
  else if (step === 3) yield call("browser_act", { action: "click", target: "Clear" });
  else if (step === 4) yield mend;
  else if (step === 5) yield call("browser_act", { action: "type", target: "Item", text: "Bread" });
  else if (step === 6) yield call("browser_act", { action: "click", target: "Add" });
  else if (step === 7) yield call("browser_act", { action: "click", target: "Clear" });
  else yield text("Add and Clear both work now.");
}

function saysWhatItSaw(seen: string[]) {
  expect(seen[1]).toContain('"Shopping list"');
  expect(seen[1]).toMatch(/\[e\d+\].*Add/);
  expect(seen[3]).toMatch(/trim/);
  expect(seen[4]).toMatch(/NOTHING HAPPENED|Nothing in the code/i);
  expect(seen[7]).toContain("Bread");
  expect(seen[7]).not.toMatch(/ERRORS/);
  expect(seen[8]).not.toMatch(/NOTHING HAPPENED/);
}

/** What the planted page throws is expected. Anything else is a fault of Atlas. */
const onlyTheirs = (errors: string[]) => expectNoErrors(errors.filter((e) => !/reading 'trim'/.test(e)));

async function newTask(page: Page, words: string) {
  await page.goto("/code");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(words);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/code\/.+/, { timeout: 30_000 });
  return box;
}

test("in Code, a page that is broken goes back to work, and is mended with the browser", async ({ page, pageErrors }) => {
  const seen: string[] = [];
  let watched = false;
  let sent = "";
  let written = 0;
  let n = -1;
  await scriptedModel(page, function* (a) {
    if (!a.tools.includes("write_file")) return yield text("Fine.");
    if (n >= 0) return yield* usesIt(n++, a, call("write_file", { path: "app.js", content: RIGHT }), seen);
    if (/opened the page after your change/.test(a.last)) {
      sent = a.last;
      n = 1;
      return yield* usesIt(0, a, call("write_file", { path: "app.js", content: RIGHT }), seen);
    }
    const made = [call("write_file", { path: "index.html", content: HTML }), call("write_file", { path: "app.js", content: WRONG }), text("The page is ready.")];
    yield made[Math.min(written++, 2)];
  });
  await newTask(page, "Make a page with a shopping list");
  // It can be watched while it does.
  void expect(page.getByText("Atlas is trying it")).toBeVisible({ timeout: 50_000 }).then(() => (watched = true), () => {});
  await expect(answer(page, "Add and Clear both work now.")).toBeVisible({ timeout: 50_000 });
  expect(watched).toBe(true);
  expect(sent).toMatch(/trim/);
  expect(sent).toContain('Nothing in the code answers when the button "Clear" is pressed');
  saysWhatItSaw(seen);
  onlyTheirs(pageErrors);
});

test("in Chat, the same", async ({ page, pageErrors }) => {
  const seen: string[] = [];
  const mending: string[] = [];
  let n = -1;
  const block = (path: string, code: string) => `\`\`\`${path.split(".").pop()} path="${path}"\n${code}\n\`\`\`\n`;
  await scriptedModel(page, function* (a) {
    if (n >= 0) return yield* usesIt(n++, a, call("workspace", { command: "create", path: "app.js", file_text: RIGHT }), seen);
    if (/does nothing/.test(a.last)) {
      expect(a.tools).toContain("browser_open");
      n = 1;
      return yield* usesIt(0, a, text(""), seen);
    }
    if (/Build a web page/.test(a.last)) {
      expect(a.tools).not.toContain("browser_open");
      return yield text(`Here it is.\n\n${block("index.html", HTML)}\n${block("app.js", WRONG)}`);
    }
    mending.push(a.last);
    yield text("I cannot tell what is wrong.");
  });
  await page.goto("/chat");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Build a web page with a shopping list");
  await page.keyboard.press("Enter");
  await expect(page.frameLocator('iframe[title="Shopping list"]').getByRole("heading", { name: "Shopping list" })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => mending.length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(mending[0]).toMatch(/trim/);
  expect(mending[0]).toContain('Nothing in the code answers when the button "Clear" is pressed');

  await box.fill("Clear does nothing, and Add is broken too. Fix it");
  await page.keyboard.press("Enter");
  await expect(answer(page, "Add and Clear both work now.")).toBeVisible({ timeout: 40_000 });
  saysWhatItSaw(seen);
  onlyTheirs(pageErrors);
});

test("the Browser pane has tabs, a console and sizes, and what is pointed at goes into the message", async ({ page, pageErrors }) => {
  const asked: Asked[] = [];
  await scriptedModel(page, function* (a) {
    if (!a.tools.includes("write_file")) return yield text("Fine.");
    asked.push(a);
    if (asked.length === 1) yield call("write_file", { path: "index.html", content: HTML.replace('<script src="app.js"></script>', '<script>clear.onclick = add.onclick = () => { console.log("pressed"); list.append(item.value || "nothing") }</script>') });
    else if (asked.length === 2) yield text("The page is ready.");
    else yield text("The heading is blue.");
  });
  const box = await newTask(page, "Make a page with a shopping list");
  await expect(answer(page, "The page is ready.")).toBeVisible({ timeout: 50_000 });
  const pane = page.getByRole("tabpanel", { name: "Browser" });
  const shown = pane.frameLocator("iframe");
  await expect(shown.getByRole("heading", { name: "Shopping list" })).toBeVisible({ timeout: 20_000 });
  const more = async (item: string) => {
    await pane.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };

  await more("Console");
  await shown.getByRole("button", { name: "Add" }).click();
  await expect(pane.getByRole("region", { name: "Console" })).toContainText("pressed");
  await pane.getByRole("button", { name: "Close the console" }).click();

  await pane.getByRole("button", { name: "Point at something" }).click();
  await shown.getByRole("heading", { name: "Shopping list" }).click();
  await expect(page.getByRole("button", { name: /^Remove heading/ })).toBeVisible();
  await box.fill("Make this blue");
  await page.keyboard.press("Enter");
  await expect(answer(page, "The heading is blue.")).toBeVisible({ timeout: 30_000 });
  expect(asked[2].last).toContain("The person points at this in the page index.html");
  expect(asked[2].last).toContain("<h1");
  await expect(page.getByRole("button", { name: /^Remove heading/ })).toHaveCount(0);

  // A page of its own beside the first, which keeps what is in it.
  await more("New tab");
  await expect(pane.getByRole("tab")).toHaveCount(2);
  await pane.getByRole("button", { name: "index.html" }).click();
  await pane.getByRole("tab").first().click();
  await expect(shown.first().locator("#list")).toContainText("nothing");
  await pane.getByRole("button", { name: /^Close Shopping list/ }).last().click();
  await expect(pane.getByRole("tab")).toHaveCount(0);

  await pane.getByRole("button", { name: "Screen size" }).click();
  await page.getByRole("menuitemradio", { name: /^Desktop/ }).click();
  await expect.poll(() => shown.locator("body").evaluate(() => innerWidth)).toBe(1280);
  expectNoErrors(pageErrors);
});

test("on a phone, what is pointed at leads back to the message", async ({ page, pageErrors }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await scriptedModel(page, () => [text(`Here it is.\n\n\`\`\`html path="index.html"\n${HTML.replace('<script src="app.js"></script>', "<script>add.onclick = clear.onclick = () => list.append(1)</script><svg width=80 height=80><g><circle cx=40 cy=40 r=30 /></g></svg>")}\n\`\`\`\n`)]);
  await page.goto("/chat");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill("Build a web page with a shopping list");
  await page.getByRole("button", { name: /^Send/ }).click();
  await page.getByRole("button", { name: /Shopping list/ }).last().click({ timeout: 20_000 });
  await page.getByRole("button", { name: "Point at something" }).click();
  // One line of a drawing means the drawing.
  await page.frameLocator('iframe[title="Shopping list"]').locator("circle").click();
  await expect(box).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove picture", exact: true })).toBeVisible();
  expectNoErrors(pageErrors);
});
