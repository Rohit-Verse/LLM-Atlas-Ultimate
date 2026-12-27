import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAgentBrowser } from "@/lib/browser/agent";
import { realChrome } from "./chrome";
import { useComputer } from "./store";
import type { SiteAsk } from "./words";

/** The browser Atlas uses, while its pages are in Chrome: what is asked of the person, and what is not done without them. */

const sent: { op: string; [k: string]: unknown }[] = [];
let heard: (n: unknown) => void = () => {};
/** Where the window is, and what happens when something is pressed there. */
let at = "";
let onAct: (args: { sure?: boolean }) => object = () => ({});

vi.mock("./runner", async (real) => ({
  ...(await real<object>()),
  lineOf: () => ({ ready: async () => {}, close: () => {}, onPage: (f: (n: unknown) => void) => ((heard = f), () => {}) }),
  callRunner: async (_c: unknown, route: string, body: { op: string; url?: string; args?: { sure?: boolean } }) => {
    if (route === "/v1/site") return { url: "http://localhost:5555/" };
    sent.push(body);
    if (body.op === "open") {
      at = body.url!;
      setTimeout(() => heard({ kind: "loaded" }), 5);
      return { url: at };
    }
    if (body.op === "look") return { url: at, value: { title: "T", lines: [`At ${at}`], faults: ["A button can hardly be seen"], width: 1, height: 1, full: 1, at: 0 } };
    if (body.op === "act") return { url: at, value: { ok: true, said: "Pressed it.", changed: [], also: [] }, ...onAct(body.args!) };
    return { url: at, value: "42" };
  },
}));

let asked: SiteAsk[] = [];
let say: (a: SiteAsk) => boolean = () => true;
const make = (owner = "a") =>
  createAgentBrowser(owner, {
    files: async () => new Map([["index.html", "<h1>Hi</h1>"]]),
    entry: () => "index.html",
    read: async () => ({ content: "as text" }),
    chrome: realChrome(owner, async (a) => (asked.push(a), say(a))),
  });
let b: ReturnType<typeof make>;

beforeEach(() => {
  sent.length = 0;
  asked = [];
  say = () => true;
  onAct = () => ({});
  useComputer.setState({ creds: { url: "http://127.0.0.1:1", token: "t" }, info: { chrome: true } as never, useChrome: true, sites: [] });
  b = make();
});
afterEach(() => b.close());

it("asks once for a site, and goes nowhere without a yes", async () => {
  say = () => false;
  const no = await b.open("https://mail.example/inbox");
  expect(no.isError).toBe(true);
  expect(no.content).toContain("did not allow Atlas to use mail.example");
  expect(sent).toHaveLength(0);
  say = () => true;
  const yes = await b.open("https://mail.example/inbox");
  expect(yes.content).toContain("At https://mail.example/inbox");
  // What looks wrong on somebody else's site is not for Atlas to mend.
  expect(yes.content).not.toContain("hardly be seen");
  await b.open("https://mail.example/sent");
  expect(asked).toHaveLength(2);
});

it("sees nothing of another site it was led to until that is allowed too", async () => {
  await b.open("https://shop.example/");
  say = (a) => a.site !== "pay.example";
  onAct = () => ((at = "https://pay.example/card"), { gone: true, url: at });
  const r = await b.act({ action: "click", target: "Pay" });
  expect(r.isError).toBe(true);
  expect(r.content).toContain("did not allow Atlas to use pay.example");
  expect(r.content).not.toContain("At https://pay.example");
  expect((await b.look()).content).toContain("did not allow");
});

it("does what weighs only after a yes, and says so when it was no", async () => {
  await b.open("https://shop.example/");
  onAct = (a) => (a.sure ? {} : { value: { ok: false, said: "Only the person can allow this here.", changed: [], also: [], asks: 'Press button "Buy"' } });
  say = () => false;
  expect((await b.act({ action: "click", target: "Buy" })).content).toContain('did not allow this: Press button "Buy" on shop.example');
  expect(sent.filter((s) => s.op === "act")).toHaveLength(1);
  say = () => true;
  expect((await b.act({ action: "click", target: "Buy" })).content).toContain("Pressed it.");
  expect(asked.at(-1)).toEqual({ kind: "act", site: "shop.example", what: 'Press button "Buy"' });
  await b.run("document.cookie");
  expect(asked.at(-1)).toMatchObject({ kind: "run", what: "document.cookie" });
});

it("uses pages of the project without asking anything", async () => {
  const r = await b.open();
  expect(sent[0]).toMatchObject({ op: "open", url: "http://localhost:5555/index.html" });
  expect(r.content).toContain("in the Chrome window");
  expect(r.content).toContain("hardly be seen");
  await b.run("1");
  expect(asked).toHaveLength(0);
});

it("goes on at the page where the person signed in meanwhile", async () => {
  await b.open("https://mail.example/login");
  b.close();
  at = "https://mail.example/inbox";
  sent.length = 0;
  b = make();
  expect((await b.look()).content).toContain("At https://mail.example/inbox");
  expect(sent.map((s) => s.op)).toEqual(["look"]);
});

it("is used by one task at a time", async () => {
  await b.open("https://shop.example/");
  const other = make("b");
  expect((await other.open("https://shop.example/")).content).toContain("Another task is using the Chrome window");
  b.close();
  expect((await other.open("https://shop.example/")).isError).toBeFalsy();
  other.close();
});

it("reads a page of the web as text once Chrome is switched off", async () => {
  useComputer.getState().setUseChrome(false);
  expect((await b.open("https://mail.example/")).content).toContain("as text");
  expect(sent).toHaveLength(0);
});
