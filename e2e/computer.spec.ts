import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, expectNoErrors, scriptedModel, test as base, type Asked } from "./fixtures";
import { answer, call, inChat, inCode, text } from "./shopping-list";

/**
 * The person's own computer: the helper runs for real, on a folder that is
 * thrown away, and opens the Chrome that is installed.
 */

interface Helper {
  /** What it prints for the person to open. */
  link: string;
  token: string;
  chrome: boolean;
}

const test = base.extend<{ folder: string; helper: Helper }>({
  // eslint-disable-next-line no-empty-pattern
  folder: async ({}, provide) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-e2e-"));
    await provide(dir);
    await new Promise((r) => setTimeout(r, 1_000));
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {});
  },
  helper: async ({ folder, baseURL }, provide) => {
    const project = path.join(folder, "shop");
    await fs.mkdir(project);
    const child = spawn(process.execPath, ["runner/atlas-runner.mjs", "--root", project, "--port", "0", "--atlas", new URL(baseURL!).origin, "--chrome-headless", "--chrome-profile", path.join(folder, "chrome")]);
    const link = await new Promise<string>((ok, no) => {
      let out = "";
      const hear = (d: Buffer) => {
        out += d;
        const m = /http\S+\/code\/connect#\S+/.exec(out);
        if (m) ok(m[0]);
      };
      child.stdout.on("data", hear);
      child.stderr.on("data", hear);
      child.on("exit", () => no(new Error(out)));
    });
    const said = new URLSearchParams(new URL(link).hash.slice(1));
    const info = (await (await fetch(`${said.get("runner")}/v1/info`, { headers: { authorization: `Bearer ${said.get("token")}` } })).json()) as { chrome: boolean };
    await provide({ link, token: said.get("token")!, chrome: info.chrome });
    // What was started ends with the page, a moment later. Only then the helper itself.
    await new Promise((r) => setTimeout(r, 1_500));
    child.kill();
  },
});

/** By way of the settings, as a person does it. */
async function letItUseChrome(page: Page, helper: Helper) {
  test.skip(!helper.chrome, "Chrome is not installed here");
  await page.goto("/chat?settings=computer");
  const settings = page.getByRole("dialog");
  await settings.getByLabel("Or paste the link here").fill(helper.link);
  await settings.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(settings.getByText("Connected to shop")).toBeVisible();
  await settings.getByRole("switch", { name: "Let Atlas use a Chrome window" }).click();
  await page.keyboard.press("Escape");
}

test.describe("in Chrome", () => {
  test("Code finds and mends what is broken, with the same steps", async ({ page, pageErrors, helper }) => {
    await letItUseChrome(page, helper);
    const seen = await inCode(page, pageErrors, { watched: false });
    expect(seen[1]).toContain("in the Chrome window");
  });

  test("Chat, the same", async ({ page, pageErrors, helper }) => {
    await letItUseChrome(page, helper);
    const seen = await inChat(page, pageErrors);
    expect(seen[1]).toContain("in the Chrome window");
  });

  test("a website is used only after a yes, and nothing is deleted on it without another", async ({ page, pageErrors, helper }) => {
    // On this computer, but under an address that is not the person's own.
    const site = http.createServer((_q, r) => r.setHeader("content-type", "text/html").end("<title>Notes</title><h1>My notes</h1><p id=n>Three notes</p><button onclick=\"n.textContent='No notes'\">Delete all</button>"));
    await new Promise<void>((r) => site.listen(0, "127.0.0.2", r));
    const url = `http://127.0.0.2:${(site.address() as { port: number }).port}/`;
    const seen: string[] = [];
    await scriptedModel(page, function* (a) {
      if (!a.tools.includes("browser_open")) return yield text("Fine.");
      expect(a.system).toContain("The Chrome window");
      seen.push(a.last);
      const steps = [call("browser_open", { page: url }), call("browser_act", { action: "click", target: "Delete all" }), call("browser_act", { action: "click", target: "Delete all" }), text("The notes are gone.")];
      yield steps[Math.min(seen.length - 1, 3)];
    });
    await letItUseChrome(page, helper);
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(`Open ${url} in the browser and delete all notes`);
    await page.keyboard.press("Enter");
    await expect(page.getByText("Let Atlas use 127.0.0.2 in Chrome?")).toBeVisible({ timeout: 20_000 });
    expect(seen).toHaveLength(1);
    await page.getByRole("button", { name: /^Allow once/ }).click();
    const ask = page.getByText('Press button "Delete all" on 127.0.0.2?');
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: /^Deny/ }).click();
    await expect(ask).toBeHidden();
    await expect(ask).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Allow once/ }).click();
    await expect(answer(page, "The notes are gone.")).toBeVisible({ timeout: 20_000 });
    expect(seen[1]).toContain("Three notes");
    expect(seen[2]).toContain("did not allow this");
    expect(seen[3]).toContain("No notes");
    site.close();
    expectNoErrors(pageErrors);
  });
});

test("a folder is worked in with its own terminal and servers, and it asks before keys and before a push", async ({ page, pageErrors, helper, folder }) => {
  const shop = path.join(folder, "shop");
  await fs.writeFile(path.join(shop, "package.json"), JSON.stringify({ name: "shop", scripts: { dev: "node serve.js" } }));
  await fs.writeFile(path.join(shop, "serve.js"), "const s=require('http').createServer((q,r)=>r.setHeader('content-type','text/html').end('<title>Shop</title><h1>Fresh bread</h1><button onclick=\"this.textContent=item.vale.x\">Buy</button>'));s.listen(0,'127.0.0.1',()=>console.log('http://localhost:'+s.address().port))");
  const asked: Asked[] = [];
  await scriptedModel(page, function* (a) {
    if (!a.tools.includes("write_file")) return yield text("Fine.");
    asked.push(a);
    const steps = [call("bash", { command: "npm run dev", run_in_background: true }), call("browser_open", {}), call("write_file", { path: ".env", content: "KEY=1" }), call("bash", { command: "git push origin main" }), text("All done here.")];
    yield steps[Math.min(asked.length - 1, 4)];
  });
  await page.goto(helper.link);
  await expect(page).toHaveURL(/\/code\/(?!connect).+/, { timeout: 30_000 });
  expect(page.url()).not.toContain(helper.token);
  const box = page.getByRole("textbox", { name: "Message" });
  await expect(box).toBeEnabled({ timeout: 30_000 });

  await box.fill("Start the shop page and look at it");
  await page.keyboard.press("Enter");
  const allow = page.getByRole("button", { name: /^Allow once/ });
  await expect(page.getByText("npm run dev").last()).toBeVisible({ timeout: 20_000 });
  await allow.click();
  await expect(page.getByText("Write .env?")).toBeVisible({ timeout: 40_000 });
  expect(asked[2].last).toContain("Fresh bread");
  await expect(page.getByRole("button", { name: /^Always/ })).toHaveCount(0);
  await expect(fs.access(path.join(shop, ".env"))).rejects.toThrow();
  await allow.click();
  await expect(page.getByText("git push origin main").last()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Always/ })).toHaveCount(0);
  expect(await fs.readFile(path.join(shop, ".env"), "utf8")).toContain("KEY=1");
  await page.getByRole("button", { name: /^Deny/ }).click();
  await expect(answer(page, "All done here.")).toBeVisible({ timeout: 20_000 });

  // The person's own page shows the same server, and can be used.
  const pane = page.getByRole("tabpanel", { name: "Browser" });
  await expect(pane.frameLocator("iframe").getByRole("heading", { name: "Fresh bread" })).toBeVisible({ timeout: 20_000 });
  await pane.frameLocator("iframe").getByRole("button", { name: "Buy" }).click();
  await expect(pane.getByRole("button", { name: "1 error" })).toBeVisible();

  // One that was started elsewhere.
  const other = http.createServer((_q, r) => r.setHeader("content-type", "text/html").end("<h1>Another server</h1>"));
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  await pane.getByRole("textbox", { name: "Address" }).fill(`localhost:${(other.address() as { port: number }).port}`);
  await page.keyboard.press("Enter");
  await expect(pane.frameLocator("iframe").getByRole("heading", { name: "Another server" })).toBeVisible({ timeout: 20_000 });
  other.close();
  // What it started ends with the page.
  await page.close();
  expectNoErrors(pageErrors.filter((e) => !/reading 'x'|item is not defined/.test(e)));
});
