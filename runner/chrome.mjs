/**
 * A Chrome window of its own that Atlas can use.
 *
 * It is the Chrome that is installed, with a profile apart from the person's:
 * their tabs, passwords and history are not in it, and what they sign in to
 * there stays there. It is steered through a pipe that only this program
 * holds, so no other program can take it over, as one could through the usual
 * debugging port. When the helper ends, the window closes.
 *
 * What a page is made of and how it is used comes from the same script Atlas
 * puts into its own previews (`script`). What this adds is what only a real
 * browser can do: presses and keys that a site cannot tell from a person's.
 *
 * Only Atlas's tab, and the tabs it opens, are looked into. Any other tab in
 * the window is the person's.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const env = process.env;
const PLACES = {
  win32: [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [path.join(d, "Google/Chrome/Application/chrome.exe"), path.join(d, "Chromium/Application/chrome.exe"), path.join(d, "Microsoft/Edge/Application/msedge.exe")]),
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"],
};
/** Chrome before the others, wherever it is. */
const RANK = /chrome\.exe$|google[- ]chrome/i;

export function findChrome() {
  if (env.ATLAS_CHROME) return fs.existsSync(env.ATLAS_CHROME) ? env.ATLAS_CHROME : null;
  const there = (PLACES[process.platform] ?? PLACES.linux).filter((p) => fs.existsSync(p));
  return there.find((p) => RANK.test(p)) ?? there[0] ?? null;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const isWeb = (url) => /^https?:\/\//i.test(url);
const isHere = (url) => {
  try {
    return /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

const KEYS = { Enter: [13, "\r"], Tab: [9, ""], Escape: [27, ""], Backspace: [8, ""], Delete: [46, ""], " ": [32, " "], ArrowLeft: [37, ""], ArrowUp: [38, ""], ArrowRight: [39, ""], ArrowDown: [40, ""], Home: [36, ""], End: [35, ""], PageUp: [33, ""], PageDown: [34, ""] };

/**
 * @param {{ binary: string, profile: string, headless?: boolean, onNews: (n: object) => void, onGone: () => void }} opts
 */
export async function openChrome(opts) {
  fs.mkdirSync(opts.profile, { recursive: true });
  const child = spawn(
    opts.binary,
    [
      "--remote-debugging-pipe",
      `--user-data-dir=${opts.profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-features=Translate",
      "--window-size=1296,900",
      ...(opts.headless ? ["--headless=new"] : []),
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: false },
  );
  const [, , , to, from] = child.stdio;

  // ── Talking to it ──
  let count = 0;
  let gone = false;
  const open = new Map();
  const heard = new Map();
  const on = (method, fn) => heard.set(method, fn);
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, no) => {
      if (gone) return no(new Error("The Chrome window was closed."));
      const id = ++count;
      open.set(id, { ok, no });
      to.write(`${JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })}\0`);
    });
  let parts = [];
  from.on("data", (d) => {
    let start = 0;
    for (let i = d.indexOf(0); i >= 0; i = d.indexOf(0, start)) {
      parts.push(d.subarray(start, i));
      start = i + 1;
      const m = JSON.parse(Buffer.concat(parts).toString("utf8"));
      parts = [];
      if (m.id) {
        const o = open.get(m.id);
        open.delete(m.id);
        if (m.error) o?.no(new Error(m.error.message));
        else o?.ok(m.result);
      } else heard.get(m.method)?.(m.params, m.sessionId);
    }
    if (start < d.length) parts.push(d.subarray(start));
  });
  const end = () => {
    if (gone) return;
    gone = true;
    for (const o of open.values()) o.no(new Error("The Chrome window was closed."));
    open.clear();
    opts.onGone();
  };
  child.on("error", end);
  child.on("exit", end);
  to.on("error", end);
  from.on("close", end);

  // ── Its tabs ──
  /** Tabs that are Atlas's. `docs` counts the pages it had, `leaving` says it is on its way to the next. The last tab is the one it is at. */
  const tabs = [];
  const bySession = (id) => tabs.find((t) => t.session === id);
  const at = () => tabs.at(-1);
  let script = "";
  let size = null;

  const news = (n) => opts.onNews(n);

  /** `go` lets a tab that was held at its beginning go on. It answers only then, but in the order it was asked. */
  async function adopt(session, target, go) {
    const tab = { session, target, url: "about:blank", main: null, docs: 0, leaving: false, stands: !go, asks: new Map(), n: 0 };
    tabs.push(tab);
    const s = (m, p) => send(m, p, session);
    const said = [
      s("Page.enable"),
      s("Page.getFrameTree").then(({ frameTree }) => {
        tab.main ??= frameTree.frame.id;
        if (!tab.docs) tab.url = frameTree.frame.url;
      }),
      s("Runtime.enable"),
      s("Runtime.addBinding", { name: "__atlasTell" }),
      s("Page.addScriptToEvaluateOnNewDocument", { source: script, runImmediately: true }),
      fit(tab),
    ];
    go?.();
    await Promise.all(said);
    return tab;
  }
  const fit = (tab) =>
    size
      ? send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 0 }, tab.session)
      : send("Emulation.clearDeviceMetricsOverride", {}, tab.session);

  on("Target.attachedToTarget", (p) => {
    const { sessionId, targetInfo: t, waitingForDebugger } = p;
    const mine = t.type === "page" && t.openerId && tabs.some((x) => x.target === t.targetId || x.target === t.openerId);
    const go = () => waitingForDebugger && send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
    if (expecting && t.type === "page" && !t.openerId) return expecting(sessionId, t.targetId, go);
    if (!mine) {
      void go();
      return void send("Target.detachFromTarget", { sessionId }).catch(() => {});
    }
    // A page of Atlas's opened another one: that is where it goes on.
    adopt(sessionId, t.targetId, () => void go())
      .then(() => {
        news({ kind: "log", level: "ask", text: "It opened a new tab, which is the one you are at now" });
      })
      .catch(() => {});
  });
  on("Target.detachedFromTarget", ({ sessionId }) => {
    const i = tabs.findIndex((t) => t.session === sessionId);
    if (i < 0) return;
    const [t] = tabs.splice(i, 1);
    for (const o of t.asks.values()) o.no(new Error("That tab was closed."));
    if (!tabs.length) news({ kind: "closed" });
  });
  on("Page.frameNavigated", ({ frame }, s) => {
    const t = bySession(s);
    if (!t || frame.parentId) return;
    t.url = frame.url + (frame.urlFragment ?? "");
    t.main = frame.id;
    t.docs++;
    t.leaving = false;
    t.stands = false;
  });
  on("Page.navigatedWithinDocument", ({ frameId, url }, s) => {
    const t = bySession(s);
    if (t && frameId === t.main) t.url = url;
  });
  on("Page.frameRequestedNavigation", ({ frameId, disposition }, s) => {
    const t = bySession(s);
    if (t && frameId === t.main && disposition === "currentTab") t.leaving = true;
  });
  // It led to a download, or nowhere after all.
  on("Page.frameStoppedLoading", ({ frameId }, s) => {
    const t = bySession(s);
    if (t && frameId === t.main) t.leaving = false;
  });
  on("Page.domContentEventFired", (_p, s) => {
    // Pages that never finish are the rule on the web. What can be read by then is there.
    const t = bySession(s);
    if (t) t.stands = true;
    const page = t?.docs;
    if (t && t === at()) setTimeout(() => t === at() && t.docs === page && news({ kind: "loaded" }), isHere(t.url) ? 8_000 : 2_500);
  });
  on("Page.javascriptDialogOpening", ({ type, message, defaultPrompt }, s) => {
    const t = bySession(s);
    // On a page of the person's own making it is a test. Anywhere else the answer is theirs to give.
    const yes = type === "beforeunload" || type === "alert" || (t && isHere(t.url));
    void send("Page.handleJavaScriptDialog", { accept: !!yes, promptText: defaultPrompt || "Test" }, s).catch(() => {});
    if (type !== "beforeunload") news({ kind: "log", level: "ask", text: type === "alert" ? `It showed a message: "${message}"` : `It asked "${message}" and was told ${yes ? "yes" : "no, because only the person may answer that on a site that is not theirs"}` });
  });
  on("Runtime.bindingCalled", ({ name, payload }, s) => {
    const t = bySession(s);
    if (!t || name !== "__atlasTell") return;
    let m;
    try {
      m = JSON.parse(payload);
    } catch {
      return;
    }
    if (m.kind === "answer") {
      const o = t.asks.get(m.id);
      t.asks.delete(m.id);
      if (m.ok) o?.ok(m.value);
      else o?.no(new Error(String(m.value).slice(0, 1_500)));
    } else if (m.kind === "hand") {
      void hand(t, m.does)
        .catch(() => {})
        .then(() => send("Runtime.evaluate", { expression: `window.__atlasAsk&&__atlasAsk(${JSON.stringify({ op: "handed", args: { id: m.id } })})` }, t.session))
        .catch(() => {});
    } else if (t === at()) news(m);
  });

  // ── Hand and keys ──
  async function hand(t, d) {
    const s = (m, p) => send(m, p, t.session);
    const mouse = (type, [x, y], more) => s("Input.dispatchMouseEvent", { type, x, y, button: "none", ...more });
    if (d.move) await mouse("mouseMoved", d.move);
    if (d.press) {
      await mouse("mouseMoved", d.press);
      await mouse("mousePressed", d.press, { button: "left", clickCount: 1 });
      await mouse("mouseReleased", d.press, { button: "left", clickCount: 1 });
    }
    if (d.drag) {
      const [a, b] = d.drag;
      await mouse("mouseMoved", a);
      await mouse("mousePressed", a, { button: "left", clickCount: 1 });
      for (let i = 1; i <= 8; i++) await mouse("mouseMoved", [a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8], { button: "left", buttons: 1 });
      await mouse("mouseReleased", b, { button: "left", clickCount: 1 });
    }
    if (typeof d.write === "string") await s("Input.insertText", { text: d.write });
    if (d.key) {
      const { key, code, ctrlKey, shiftKey, altKey, metaKey } = d.key;
      const [vk, text] = KEYS[key] ?? [key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0, key.length === 1 ? key : ""];
      const modifiers = (altKey ? 1 : 0) + (ctrlKey ? 2 : 0) + (metaKey ? 4 : 0) + (shiftKey ? 8 : 0);
      const said = ctrlKey || altKey || metaKey ? "" : text;
      const e = { key, code, windowsVirtualKeyCode: vk, modifiers };
      await s("Input.dispatchKeyEvent", { type: said ? "keyDown" : "rawKeyDown", ...e, ...(said && { text: said, unmodifiedText: said }) });
      await s("Input.dispatchKeyEvent", { type: "keyUp", ...e });
    }
  }

  // ── What Atlas asks for ──
  let expecting = null;
  async function newTab() {
    const session = new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error("Chrome did not open a tab.")), 10_000);
      expecting = (s, target, go) => {
        expecting = null;
        clearTimeout(timer);
        go();
        ok([s, target]);
      };
    });
    await send("Target.createTarget", { url: "about:blank" });
    return adopt(...(await session));
  }

  await Promise.race([
    send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }),
    pause(15_000).then(() => Promise.reject(new Error("Chrome did not start."))),
  ]);

  return {
    alive: () => !gone,
    url: () => at()?.url ?? "",
    /** Go to a page. The script is what Atlas sees it with. */
    async open(url, o) {
      if (!isWeb(url)) throw new Error("Only pages with an http or https address can be opened.");
      size = o.size ?? null;
      const other = o.script !== script;
      script = o.script;
      if (other) for (const t of tabs.splice(0)) await send("Target.closeTarget", { targetId: t.target }).catch(() => {});
      const t = at() ?? (await newTab());
      await fit(t);
      const r = await send("Page.navigate", { url }, t.session);
      if (r.errorText && r.errorText !== "net::ERR_ABORTED") throw new Error(`The page could not be reached (${r.errorText.replace(/^net::/, "")}).`);
    },
    /** Something the script in the page does: look, act, faults. `gone` when the page went elsewhere meanwhile. */
    async ask(op, args, patience) {
      const t = at();
      if (!t) throw new Error("No page is open.");
      const id = `${++t.n}`;
      const answer = new Promise((ok, no) => t.asks.set(id, { ok, no }));
      answer.catch(() => {});
      // On a slow line or a busy computer its first words may still be on the way.
      const there = () => send("Runtime.evaluate", { expression: "!!document.body", returnByValue: true }, t.session).then((r) => !!r.result?.value, () => true);
      for (let i = 0; i < 60 && at() === t && !(await there()); i++) await pause(100);
      const was = t.docs;
      await send("Runtime.evaluate", { expression: `window.__atlasAsk?(__atlasAsk(${JSON.stringify({ id, op, args })}),1):0`, returnByValue: true }, t.session).then((r) => {
        if (!r.result?.value) t.asks.get(id)?.no(new Error("This page cannot be looked into."));
      });
      let value;
      let left = false;
      for (const until = Date.now() + patience; ; ) {
        const r = await Promise.race([answer.then((v) => ({ v })), pause(150)]);
        if (r) {
          value = r.v;
          break;
        }
        // Its page is gone, and with it whoever would have answered.
        if (at() !== t || t.docs !== was) {
          left = true;
          break;
        }
        if (Date.now() > until) throw new Error("The page does not answer. Something in it may be running without end.");
      }
      t.asks.delete(id);
      if (op === "act") {
        // A link was pressed: what it leads to is the answer, not the page that was left.
        const elsewhere = () => t.leaving || at() !== t || t.docs !== was;
        // A link says so a little later, and more so in a new tab on a busy computer.
        const patient = left ? 0 : /^Pressed link/.test(value?.said ?? "") ? 1_000 : 150;
        for (const until = Date.now() + patient; !elsewhere() && Date.now() < until; ) await pause(30);
        for (let i = 0; i < 100 && t.leaving && at() === t; i++) await pause(100);
        left ||= at() !== t || t.docs !== was;
        for (let i = 0; left && i < 80 && at() && !at().stands; i++) await pause(100);
      }
      return left ? { gone: true, url: at()?.url ?? "" } : { value, url: t.url };
    },
    async run(code, patience) {
      const t = at();
      if (!t) throw new Error("No page is open.");
      const evaluate = (expression, replMode = true) => send("Runtime.evaluate", { expression, replMode, awaitPromise: true, timeout: patience, userGesture: true }, t.session);
      let r = await evaluate(code);
      // With a return in it, it is the inside of a function.
      if (r.exceptionDetails?.exception?.className === "SyntaxError") r = await evaluate(`(async()=>{${code}\n})()`, false);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      const { result } = r;
      if (!result.objectId) return { value: result.type === "undefined" ? "undefined" : typeof result.value === "string" ? result.value : (result.unserializableValue ?? JSON.stringify(result.value)), url: t.url };
      const said = await send(
        "Runtime.callFunctionOn",
        {
          objectId: result.objectId,
          returnByValue: true,
          functionDeclaration: `function(){var a=this;if(a.nodeType===1)return a.outerHTML.slice(0,2000);if(a instanceof NodeList||a instanceof HTMLCollection)return a.length+' elements: '+Array.prototype.slice.call(a,0,10).map(function(e){return e.outerHTML.slice(0,160)}).join('\\n');if(typeof a==='function')return 'function '+a.name;try{return JSON.stringify(a)}catch(e){return String(a)}}`,
        },
        t.session,
      );
      return { value: String(said.result.value ?? result.description ?? ""), url: t.url };
    },
    front: () => at() && send("Target.activateTarget", { targetId: at().target }),
    close() {
      if (gone) return;
      send("Browser.close").catch(() => {});
      setTimeout(() => !gone && child.kill(), 2_000).unref();
    },
  };
}

export const defaultProfile = () => path.join(os.homedir(), ".atlas", "chrome");
