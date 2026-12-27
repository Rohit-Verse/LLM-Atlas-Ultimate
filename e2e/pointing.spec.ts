import type { Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";
import { expect, expectNoErrors, gate, scriptedModel, test } from "./fixtures";

/**
 * What a person points at changes what Atlas does next: lines that changed,
 * words of the plan, what a terminal printed, an answer from the side chat.
 * (A thing in the page is in browser.spec.ts.) The model here does only what
 * it finds in what it is sent.
 */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
let calls = 0;
const call = (name: string, args: unknown): WireEvent => ({ type: "tool_call", id: `p-${++calls}`, name, arguments: JSON.stringify(args) });
const answer = (page: Page, words: string | RegExp) => page.locator(".prose-atlas").filter({ hasText: words }).last();
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const pane = (page: Page, name: string) => page.getByRole("tabpanel", { name, exact: true });
const open = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Panes", exact: true }).click();
  await page.getByRole("menuitem", { name: new RegExp(`^${name}`) }).click();
};
const say = async (page: Page, words: string) => {
  await box(page).fill(words);
  await page.keyboard.press("Enter");
};

const PLAN = "A page for the bakery.\n\n1. Write index.html with the menu\n2. Write style.css in warm colours\n3. Look at it on a phone";

/** Comments on words of the plan with the mouse, as a person would. */
async function commentOnPlan(page: Page, words: string, comment: string) {
  const plan = pane(page, "Plan");
  await plan.getByText(words).selectText();
  await plan.getByRole("button", { name: "Comment", exact: true }).click();
  await plan.getByRole("textbox", { name: /^Comment on/ }).fill(comment);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Remove Plan:/ })).toBeVisible();
}

test("in Code, a comment on the plan, an edit of it and a comment on a line each change what is made", async ({ page, pageErrors }) => {
  let step = 0;
  let approved = "";
  await scriptedModel(page, function* (a) {
    if (!a.tools.includes("write_file")) return yield text("Fine.");
    if (step === 0) {
      step = 1;
      return yield call("exit_plan_mode", { plan: PLAN });
    }
    if (step === 1) {
      // It goes by the comment: without it, the colours stay warm.
      step = 2;
      return yield call("exit_plan_mode", { plan: PLAN.replace("warm", /comment: Cool blues/.test(a.all) ? "cool" : "warm") });
    }
    if (step === 2) {
      step = 3;
      approved = a.last;
      yield call("write_file", { path: "index.html", content: "<h1>Rye and Stone</h1>\n<p>Bread</p>\n" });
      return;
    }
    if (step === 3) {
      step = 4;
      return yield call("write_file", { path: "style.css", content: "h1 { color: navy }\n" });
    }
    if (step === 4) {
      step = 5;
      return yield text("The page is there.");
    }
    if (step === 5) {
      step = 6;
      const said = /index\.html, line 2:[\s\S]*Their comment: (.+)/.exec(a.all)?.[1] ?? "nothing";
      return yield call("write_file", { path: "index.html", content: `<h1>Rye and Stone</h1>\n<p>${said}</p>\n` });
    }
    yield text("Changed.");
  });
  await page.goto("/code");
  await page.getByRole("button", { name: /^Mode:/ }).click();
  await page.getByRole("menuitem", { name: /plan/i }).click();
  await say(page, "Make a page for a bakery");

  await expect(pane(page, "Plan")).toContainText("Write style.css in warm colours", { timeout: 50_000 });
  await commentOnPlan(page, "Write style.css in warm colours", "Cool blues");
  await box(page).press("Enter");
  await expect(pane(page, "Plan")).toContainText("Write style.css in cool colours", { timeout: 20_000 });

  await pane(page, "Plan").getByRole("button", { name: "Edit" }).click();
  await pane(page, "Plan").getByRole("textbox", { name: "The plan" }).fill(PLAN.replace("in warm colours", "in navy"));
  await page.getByRole("button", { name: /^Start(?!,)/ }).filter({ visible: true }).click();
  await expect(answer(page, "The page is there.")).toBeVisible({ timeout: 50_000 });
  expect(approved).toContain("changed the plan and approved it");
  expect(approved).toContain("Write style.css in navy");
  // Ticked off by the files, without a word of the model.
  await expect(pane(page, "Plan").getByLabel("Done")).toHaveCount(2);

  await open(page, "Changes");
  const changes = pane(page, "Changes");
  await changes.getByRole("region", { name: "index.html" }).getByRole("button", { name: "Comment on line 2" }).click();
  await changes.getByRole("textbox", { name: /^Comment on/ }).fill("Sourdough and rye");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Remove index.html, line 2" })).toBeVisible();
  // The comment is enough: nothing else has to be written.
  await box(page).press("Enter");
  await expect(answer(page, "Changed.")).toBeVisible({ timeout: 50_000 });
  await expect(changes).toContainText("Sourdough and rye", { timeout: 20_000 });
  expectNoErrors(pageErrors);
});

test("in Chat, a comment on the plan and one on a line change the page", async ({ page, pageErrors }) => {
  const file = (words: string) => text(`Here it is.\n\n\`\`\`html path="index.html"\n<!DOCTYPE html>\n<title>Bakery</title>\n<h1>${words}</h1>\n\`\`\`\n`);
  let plans = 0;
  let started = "";
  await scriptedModel(page, function* (a) {
    if (a.tools.includes("exit_plan_mode")) return yield call("exit_plan_mode", { plan: plans++ && /comment: Cool blues/.test(a.all) ? PLAN.replace("warm", "cool") : PLAN });
    started ||= a.all;
    const said = /index\.html, line 3:[\s\S]*Their comment: (.+)/.exec(a.all)?.[1];
    yield file(said ?? "Bread");
  });
  await page.goto("/chat");
  await page.getByRole("button", { name: "Add files and more" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Plan first/ }).click();
  await page.keyboard.press("Escape");
  await say(page, "Build a web page for a bakery");
  await expect(pane(page, "Plan")).toContainText("in warm colours", { timeout: 20_000 });
  await commentOnPlan(page, "Write style.css in warm colours", "Cool blues");
  await box(page).press("Enter");
  await expect(pane(page, "Plan")).toContainText("in cool colours", { timeout: 20_000 });
  // A yes takes along what was said to the plan.
  await commentOnPlan(page, "Look at it on a phone", "Not needed");
  await page.getByRole("button", { name: /^Start(?!,)/ }).filter({ visible: true }).click();
  await expect(page.getByRole("button", { name: /^Remove Plan:/ })).toHaveCount(0);
  const shown = page.frameLocator('iframe[title="Bakery"]');
  await expect(shown.getByRole("heading", { name: "Bread" })).toBeVisible({ timeout: 30_000 });
  expect(started).toMatch(/goes before what the plan says:[\s\S]*Look at it on a phone[\s\S]*comment: Not needed/);
  await expect(page.getByRole("button", { name: /^Stop/ })).toHaveCount(0, { timeout: 30_000 });

  await open(page, "Changes");
  await pane(page, "Changes").getByRole("button", { name: "Comment on line 3" }).click();
  await pane(page, "Changes").getByRole("textbox", { name: /^Comment on/ }).fill("Rye and Stone");
  await page.keyboard.press("Enter");
  await box(page).press("Enter");
  await expect(pane(page, "Changes")).toContainText("Rye and Stone", { timeout: 30_000 });
  expectNoErrors(pageErrors);
});

test("Chat has a terminal on its files, and what is marked there goes into the message", async ({ page, pageErrors }) => {
  await scriptedModel(page, (a) => [text(/order\.csv/.test(a.all) && /rye,12/.test(a.all.split("The person points at this in the terminal").at(-1)!) && a.all.includes("in the terminal") ? "You sold 12 rye." : "Hello.")]);
  await page.goto("/chat");
  await say(page, "Hello");
  await expect(answer(page, "Hello.")).toBeVisible({ timeout: 20_000 });
  await open(page, "Terminal");
  const terminal = pane(page, "Terminal");
  const rows = terminal.locator(".xterm-rows").first();
  await expect(rows).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("group", { name: "Terminal 1" }).click();
  await page.keyboard.type("echo rye,12 > order.csv && cat order.csv | tr a-z A-Z\n");
  await expect(rows).toContainText("RYE,12", { timeout: 20_000 });
  // Real Python, in a worker of its own, on the same files. The first time it is fetched.
  await page.keyboard.type("python -c \"print(int(open('order.csv').read().split(',')[1]) * 3)\"\n");
  await expect(rows).toContainText("36", { timeout: 60_000 });
  await page.keyboard.type("clear\n");
  await page.keyboard.type("cat order.csv\n");
  // Three clicks mark a line.
  const line = rows.locator("> div").filter({ hasText: /^rye,12/ });
  await expect(line).toBeVisible();
  await line.click({ clickCount: 3, position: { x: 10, y: 6 } });
  await terminal.getByRole("button", { name: "Add to message" }).click();
  await expect(page.getByRole("button", { name: /^Remove Terminal 1/ })).toBeVisible();
  await say(page, "What did I sell in order.csv?");
  await expect(answer(page, "You sold 12 rye.")).toBeVisible({ timeout: 20_000 });
  // What was made by hand is a file of the chat like any other.
  await open(page, "Files");
  await expect(pane(page, "Files")).toContainText("order.csv");
  expectNoErrors(pageErrors);
});

test("in Chat, a script of Atlas runs for real, shows in its own terminal, and can be stopped alone", async ({ page, pageErrors }) => {
  const told: string[] = [];
  await scriptedModel(page, function* (a) {
    if (!a.tools.includes("run_python")) return yield text("Fine.");
    told.push(a.last);
    if (told.length === 1) yield call("run_python", { code: "print(6 * 7)" });
    else if (told.length === 2) yield call("run_python", { code: "# Count for ever\nimport time\nwhile True:\n    time.sleep(0.1)" });
    else yield text("The number is 42.");
  });
  await page.goto("/chat");
  await say(page, "Calculate 6 times 7 with Python");
  await expect.poll(() => told.length, { timeout: 60_000 }).toBeGreaterThan(1);
  expect(told[1]).toContain("42");
  await open(page, "Terminal");
  await pane(page, "Terminal").getByRole("tab", { name: "Atlas" }).click();
  await expect(pane(page, "Terminal").getByRole("tabpanel", { name: "Atlas" }).locator(".xterm-rows")).toContainText(">>> print(6 * 7)");
  await open(page, "Background");
  await pane(page, "Background").getByRole("button", { name: "Stop Count for ever" }).click();
  await expect(answer(page, "The number is 42.")).toBeVisible({ timeout: 20_000 });
  expect(told[2]).toContain("The person stopped this");
  expectNoErrors(pageErrors);
});

test("a side chat knows the conversation, adds nothing to it, and an answer can be sent there", async ({ page, pageErrors }) => {
  const main: string[] = [];
  const rest = gate();
  await scriptedModel(page, async function* (a) {
    if (/answering in a side chat/.test(a.system)) return yield text(/sourdough/i.test(a.system) ? "It needs a starter." : "I do not know what this is about.");
    main.push(a.all);
    if (main.length === 1) {
      yield text("Sourdough takes two days. ");
      await rest.until;
      return yield text("That is all.");
    }
    yield text(/From a side chat[\s\S]*It needs a starter/.test(a.all) ? "Then begin with the starter." : "What do you mean?");
  });
  await page.goto("/chat");
  await say(page, "How long does bread take?");
  await expect(answer(page, "Sourdough takes two days.")).toBeVisible({ timeout: 20_000 });
  // While the main answer is still being written.
  await open(page, "Side chat");
  const side = pane(page, "Side chat");
  // Opened to be typed in: it has the keyboard.
  await expect(side.getByRole("textbox", { name: "Side chat message" })).toBeFocused();
  await page.keyboard.type("What does it need?");
  await page.keyboard.press("Enter");
  await expect(side.getByText("It needs a starter.")).toBeVisible({ timeout: 20_000 });
  rest.go();
  await expect(answer(page, "That is all.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Stop/ })).toHaveCount(0, { timeout: 20_000 });
  await say(page, "And now?");
  await expect(answer(page, "What do you mean?")).toBeVisible({ timeout: 20_000 });
  expect(main[1]).not.toContain("starter");

  await side.getByRole("button", { name: "Send to main conversation" }).click();
  await expect(box(page)).toBeFocused();
  await say(page, "Go by this");
  await expect(answer(page, "Then begin with the starter.")).toBeVisible({ timeout: 20_000 });
  expectNoErrors(pageErrors);
});

test("in Code, a helper shows among the work that goes on, and can be stopped alone", async ({ page, pageErrors }) => {
  let reported = "";
  const never = gate();
  await scriptedModel(page, async function* (a) {
    if (!a.tools.includes("write_file")) {
      if (a.tools.includes("read_file")) await Promise.race([never.until, new Promise((r) => a.gone.addEventListener("abort", r))]);
      return yield text("Fine.");
    }
    if (!a.last.includes("person stopped")) return yield call("task", { description: "Look through the files", prompt: "Find every file" });
    reported = a.last;
    yield text("Then I go on without it.");
  });
  await page.goto("/code");
  await say(page, "Find out what is here");
  await expect(page).toHaveURL(/\/code\/.+/, { timeout: 30_000 });
  await open(page, "Background");
  const background = pane(page, "Background");
  await expect(background.getByText("Look through the files")).toBeVisible({ timeout: 40_000 });
  await background.getByRole("button", { name: "Stop Look through the files" }).click();
  await expect(answer(page, "Then I go on without it.")).toBeVisible({ timeout: 20_000 });
  await expect(background).toContainText("Stopped");
  expect(reported).toContain("Do not start it again");
  expectNoErrors(pageErrors);
});
