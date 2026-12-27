import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { expect, expectNoErrors, scriptedModel, type Asked } from "./fixtures";

/**
 * A page with an error that only shows when it is used, and a button that does
 * nothing. Both have to come back to the model, and it has to be able to find
 * and mend them with the browser alone: beside the conversation, and in Chrome.
 */

export const text = (t: string): WireEvent => ({ type: "delta", text: t });
let calls = 0;
export const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `call-${++calls}`, name, arguments: JSON.stringify(args) });
export const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words });

export const HTML = `<!DOCTYPE html>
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

export async function newTask(page: Page, words: string) {
  await page.goto("/code");
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(words);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/code\/.+/, { timeout: 30_000 });
  return box;
}

/** Code builds the page, is told what is wrong with it, and mends it. */
export async function inCode(page: Page, pageErrors: string[], how: { watched: boolean }): Promise<string[]> {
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
  expect(watched).toBe(how.watched);
  expect(sent).toMatch(/trim/);
  expect(sent).toContain('Nothing in the code answers when the button "Clear" is pressed');
  saysWhatItSaw(seen);
  onlyTheirs(pageErrors);
  return seen;
}

/** Chat, the same. */
export async function inChat(page: Page, pageErrors: string[]): Promise<string[]> {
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
  return seen;
}
