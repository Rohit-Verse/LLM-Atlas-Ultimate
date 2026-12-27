import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import type { WireEvent } from "../lib/agent-core/loop";
import { slidesOf } from "../lib/chat/files/slides";
import { FILE_SKILL_SOURCES } from "../lib/skills/files";
import { type Asked, expect, expectNoErrors, scriptedModel, test } from "./fixtures";

/**
 * The recipes for files, run as they stand in the real Python of the app. What
 * comes out is opened with a reader that has nothing to do with what wrote it.
 * With KEEP_MADE set the files are left there, to be opened in Office itself.
 */

const text = (t: string): WireEvent => ({ type: "delta", text: t });
let calls = 0;
const run = (code: string): WireEvent => ({ type: "tool_call", id: `m-${++calls}`, name: "run_python", arguments: JSON.stringify({ code }) });
const say = async (page: Page, words: string) => {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(words);
  await page.keyboard.press("Enter");
};
const recipe = (name: string) => {
  const source = FILE_SKILL_SOURCES.find((s) => s.includes(`name: ${name}`))!;
  return /```python\n([\s\S]*?)```/.exec(source)![1];
};

/** The file, opened beside the chat. */
async function look(page: Page, file: string) {
  await page.getByRole("button", { name: new RegExp(`^${file.replace(".", "\\.")}.*Open$`) }).click();
  const pane = page.getByRole("tabpanel", { name: "Files", exact: true });
  await expect(pane.getByRole("button", { name: "All files" })).toBeVisible();
  if (process.env.KEEP_MADE) {
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: path.join(process.env.KEEP_MADE, "office", `view-${file}.png`) });
  }
  return pane;
}

/** Asks for a file, and gives back what was made and what the model was told about it. */
async function make(page: Page, ask: string, code: string, file: string) {
  const seen: Asked[] = [];
  await scriptedModel(page, function* (a) {
    seen.push(a);
    if (/Checked:|Traceback|Error/.test(a.last)) return yield text("The file is ready.");
    yield run(code);
  });
  await page.goto("/chat");
  await say(page, ask);
  const chip = page.getByRole("button", { name: `Download ${file}` }).first();
  await expect(page.locator(".prose-atlas").filter({ hasText: "The file is ready." })).toBeVisible({ timeout: 80_000 });
  const told = seen.find((a) => /Checked:|Traceback|Error/.test(a.last))?.last ?? "";
  expect(told).toContain(`Checked: ${file} opens`);
  expect(told).toContain("Nothing is wrong with it.");
  // The recipe is in front of the model before it begins.
  expect(seen[0].system).toContain("Start from this script");
  const [download] = await Promise.all([page.waitForEvent("download"), chip.click()]);
  const bytes = readFileSync((await download.path())!);
  if (process.env.KEEP_MADE) {
    mkdirSync(process.env.KEEP_MADE, { recursive: true });
    writeFileSync(path.join(process.env.KEEP_MADE, file), bytes);
  }
  return { bytes, told };
}

test.describe("the recipes for files", () => {
  test.setTimeout(100_000);

  test("Excel: formulas have their results in the file", async ({ page, pageErrors }) => {
    const { bytes, told } = await make(page, "Make an Excel file of the sales in March", recipe("Excel files"), "sales.xlsx");
    const book = XLSX.read(bytes, { cellFormula: true });
    expect(book.Sheets.Sales.D7).toMatchObject({ f: "SUM(D4:D6)", v: 420 * 95 + 610 * 60 + 280 * 120 });
    expect(told).toContain("5 formulas");
    await expect((await look(page, "sales.xlsx")).getByRole("cell", { name: "₹1,10,100" })).toBeVisible();
    expectNoErrors(pageErrors);
  });

  test("Word: headings, a table and a list", async ({ page, pageErrors }) => {
    const { bytes } = await make(page, "Write a Word document proposing a second oven", recipe("Word documents"), "proposal.docx");
    const { value } = await mammoth.convertToHtml({ buffer: bytes });
    expect(value).toContain("What we suggest</h1>");
    expect(value).toContain("₹3,65,000");
    expect(value).toMatch(/<ol>[^]*Bake twice a day from May/);
    await expect((await look(page, "proposal.docx")).frameLocator("iframe").getByRole("heading", { name: "What it costs" })).toBeVisible();
    expectNoErrors(pageErrors);
  });

  test("PowerPoint: everything is inside the slide", async ({ page, pageErrors }) => {
    const { bytes, told } = await make(page, "Make a PowerPoint about a second oven", recipe("PowerPoint presentations"), "oven.pptx");
    expect(told).toContain("3 slides");
    const { slides } = await slidesOf(bytes);
    expect(slides[2].shapes.find((s) => s.kind === "chart")?.chart).toMatchObject({ kind: "bar", names: ["Today", "With two ovens"], series: [{ values: [420, 860] }] });
    const pane = await look(page, "oven.pptx");
    await expect(pane.getByRole("group", { name: "Slide 2" }).getByText("We sell out by eleven in the morning")).toBeVisible();
    await expect(pane.getByRole("img", { name: /Today 420, With two ovens 860/ })).toBeVisible();
    expectNoErrors(pageErrors);
  });

  test("PDF: with the sign for rupees", async ({ page, pageErrors }) => {
    const { bytes, told } = await make(page, "Make a PDF proposing a second oven", recipe("PDF files"), "proposal.pdf");
    expect(told).toContain("1 page");
    // Lettered with our font, which has it.
    expect(bytes.toString("latin1")).toContain("Inter-Regular");
    await expect((await look(page, "proposal.pdf")).getByRole("img", { name: "Page 1" })).toBeVisible({ timeout: 20_000 });
    expectNoErrors(pageErrors);
  });
});
