import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRunner, type Runner } from "../../runner/atlas-runner.mjs";
import { findChrome } from "../../runner/chrome.mjs";
import { chromeScript } from "@/lib/browser/bridge/script";
import { readReport, type ActReport, type PageLook } from "@/lib/browser/bridge/protocol";
import { callRunner, lineOf } from "./runner";

/** The Chrome window, with the Chrome that is installed. Unseen, and with a profile that is thrown away. */

vi.setConfig({ testTimeout: 40_000, hookTimeout: 40_000 });

const PAGE = `<!doctype html><title>Shop</title><h1>Shop</h1>
<label>Item <input id="item"></label><button id="add">Add</button><ul id="list"></ul>
<a href="/two">Second page</a> <a href="/new" target="_blank">In a new tab</a>
<select id="size"><option>Small</option><option>Large</option></select>
<button id="ask">Ask me</button><button id="same">Again</button><input aria-label="Card" autocomplete="cc-number" value="4242"><input type="password" aria-label="Pin" value="Quince-77-harbour">
<script>
add.onclick=(e)=>{list.innerHTML+='<li>'+item.value+(e.isTrusted?' by hand':' by script')+'</li>'};
ask.onclick=()=>{document.title=confirm('Sure?')?'yes':'no'};
same.onclick=()=>location.reload();
item.onkeydown=(e)=>{if(e.key==='Enter')list.innerHTML+='<li>entered '+item.value+'</li>'};
</script>`;

const there = findChrome();
let dir: string;
let runner: Runner;
let web: http.Server;
let base: string;
const news: Record<string, unknown>[] = [];
type Got<T> = { value: T; url: string; gone?: boolean };
const chrome = <T = PageLook>(op: string, more: object = {}) => callRunner<Got<T>>(runner, "/v1/chrome", { op, script: chromeScript(), ...more });
const act = async (args: object) => {
  const r = await chrome<ActReport>("act", { args });
  return { ...r, value: readReport(r.value)! };
};

describe.skipIf(!there)("the Chrome window", () => {
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-chrome-"));
    runner = await createRunner({ root: dir, port: 0, chromeHeadless: true, chromeProfile: path.join(dir, "profile") });
    web = http.createServer((q, s) => {
      s.setHeader("content-type", "text/html");
      // As strict as large sites are: nothing in the page may use eval.
      s.setHeader("content-security-policy", "script-src 'unsafe-inline'");
      const send = () => s.end(q.url === "/" ? PAGE : `<title>${q.url}</title><h1>You are at ${q.url}</h1>`);
      if (q.url === "/two") setTimeout(send, 700);
      else send();
    });
    await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
    lineOf(runner).onPage((n) => news.push(n as Record<string, unknown>));
    await lineOf(runner).ready();
  });
  afterAll(async () => {
    lineOf(runner).close();
    await runner?.close();
    web?.close();
    await new Promise((r) => setTimeout(r, 1_500));
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }).catch(() => {});
  });

  it("opens a page, sees it, and uses it with a real hand", async () => {
    await chrome("open", { url: `${base}/` });
    await vi.waitFor(() => expect(news.some((n) => n.kind === "loaded")).toBe(true), { timeout: 10_000 });
    const { value: l } = await chrome("look");
    expect(l.title).toBe("Shop");
    expect(l.lines.join("\n")).toMatch(/\[e\d+\] button "Add"/);
    // What only the person may type is not read out either.
    expect(l.lines.join("\n")).toMatch(/"Card"[^\n]*filled in[^]*"Pin"[^\n]*filled in/);
    expect(l.lines.join("\n")).not.toMatch(/4242|Quince/);
    expect((await act({ action: "type", target: "Item", text: "Brot für ₹40" })).value.said).toContain("Wrote");
    expect((await act({ action: "click", target: "Add" })).value.changed.join()).toContain("Brot für ₹40 by hand");
    expect((await act({ action: "type", target: "Item", text: "Milk\n" })).value.changed.join()).toContain("entered Milk");
    expect((await act({ action: "select", target: "size", text: "Large" })).value.said).toContain("Large");
    expect((await act({ action: "click", target: "Nothing like it" })).value.ok).toBe(false);
  });

  it("runs code where the page itself may not, and says what went wrong", async () => {
    expect((await chrome<string>("run", { code: "document.querySelectorAll('li').length" })).value).toBe("2");
    expect((await chrome<string>("run", { code: "const n = 2; return n + 1" })).value).toBe("3");
    expect((await chrome<string>("run", { code: "await Promise.resolve({a:1})" })).value).toBe('{"a":1}');
    await expect(chrome("run", { code: "nope.nope" })).rejects.toThrow(/nope is not defined/);
  });

  it("answers for a page of the person's own, and tells", async () => {
    await act({ action: "click", target: "Ask me" });
    expect((await chrome("look")).value.title).toBe("yes");
    expect(JSON.stringify(news)).toContain("was told yes");
  });

  it("waits for the page a press leads to, also one that is slow, the same again, or in a new tab", async () => {
    expect((await act({ action: "click", target: "Again" })).gone).toBe(true);
    const two = await act({ action: "click", target: "Second page" });
    expect(two).toMatchObject({ gone: true, url: `${base}/two` });
    expect((await chrome("look")).value.lines.join()).toContain("You are at /two");
    await chrome("open", { url: `${base}/` });
    await vi.waitFor(async () => expect((await chrome("look")).value.title).toBe("Shop"));
    const tab = await act({ action: "click", target: "In a new tab" });
    expect(tab).toMatchObject({ gone: true, url: `${base}/new` });
  });

  it("goes nowhere but to pages of the web", async () => {
    await expect(chrome("open", { url: "file:///C:/Windows/win.ini" })).rejects.toThrow(/http/);
    await expect(chrome("open", { url: "chrome://settings" })).rejects.toThrow(/http/);
    await expect(chrome("open", { url: "http://127.0.0.1:1/" })).rejects.toThrow(/could not be reached/);
  });

  it("asks before what cannot be taken back, and leaves passwords to the person, on a site that is not theirs", async () => {
    // A name that is not this computer's, answered by this computer.
    const shop = `<title>Bank</title><form method="post" action="/x"><input name="q" aria-label="Sum"><input type="password" aria-label="Password"><button>Go</button></form><button onclick="document.title='gone'">Delete all</button><button onclick="document.title='more'">Show more</button>`;
    await chrome("open", { url: `${base}/` });
    await vi.waitFor(async () => expect((await chrome("look")).value.title).toBe("Shop"));
    await chrome("run", { code: `document.open();document.write(${JSON.stringify(shop)});document.close()` });
    // Here it is the person's own, so nothing is asked.
    expect((await act({ action: "type", target: "Password", text: "test" })).value.ok).toBe(true);
    const site = chromeScript().replace("location.hostname)", "'bank.example')");
    const on = <T,>(op: string, more: object) => callRunner<Got<T>>(runner, "/v1/chrome", { op, ...more });
    await on("open", { url: `${base}/`, script: site });
    await vi.waitFor(async () => expect((await on<PageLook>("look", {})).value.title).toBe("Shop"));
    await on("run", { code: `document.body.innerHTML=${JSON.stringify(shop)}` });
    const press = async (args: object) => (await on<ActReport>("act", { args })).value;
    expect(await press({ action: "click", target: "Delete all" })).toMatchObject({ ok: false, asks: 'Press button "Delete all"' });
    expect(await press({ action: "click", target: "Go" })).toMatchObject({ ok: false, asks: 'Press button "Go"' });
    expect(await press({ action: "type", target: "Sum", text: "5\n" })).toMatchObject({ ok: false, asks: 'Press button "Go"' });
    expect((await press({ action: "type", target: "Password", text: "x" })).said).toContain("Only the person");
    expect(await press({ action: "click", target: "Show more" })).toMatchObject({ ok: true });
    expect(await press({ action: "click", target: "Delete all", sure: true })).toMatchObject({ ok: true });
  });
});
