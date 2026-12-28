import { expect, expectNoErrors, scriptedModel, test, type Asked } from "./fixtures";
import { answer, call, HTML, inChat, inCode, newTask, text } from "./shopping-list";

/** Atlas uses what it makes. */

test("in Code, a page that is broken goes back to work, and is mended with the browser", async ({ page, pageErrors }) => {
  await inCode(page, pageErrors, { watched: true });
});

test("in Chat, the same", async ({ page, pageErrors }) => {
  await inChat(page, pageErrors);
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

test("Atlas moves a slider with the keys", async ({ page }) => {
  const asked: Asked[] = [];
  const slider = '<!doctype html><title>Tip</title><h1>Tip</h1><label>Tip <input id="tip" type="range" min="0" max="30" value="15"></label><p id="out">15%</p><script>tip.oninput = () => (out.textContent = tip.value + "%")</script>';
  await scriptedModel(page, function* (a) {
    if (!a.tools.includes("write_file")) return yield text("Fine.");
    asked.push(a);
    if (asked.length === 1) yield call("write_file", { path: "index.html", content: slider });
    else if (asked.length === 2) yield call("browser_open", { url: "index.html" });
    else if (asked.length === 3) yield call("browser_act", { action: "press", target: "Tip", text: "ArrowRight" });
    else if (asked.length === 4) yield call("browser_act", { action: "press", target: "Tip", text: "End" });
    else if (asked.length === 5) yield call("browser_act", { action: "drag", target: "Tip", text: "80%" });
    else yield text("The slider works.");
  });
  await newTask(page, "Make a page with a tip slider");
  await expect(answer(page, "The slider works.")).toBeVisible({ timeout: 50_000 });
  expect(asked[3].last).toContain("16%");
  expect(asked[4].last).toContain("30%");
  expect(asked[5].last).toContain("use type with the value");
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
