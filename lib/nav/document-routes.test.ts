import { readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../../next.config.mjs";
import { FRAMED, STRICT_ONLY, isFramed, navigateTo, needsDocumentNav } from "./document-routes";

describe("the pages of one document", () => {
  it("are all those with the menu", () => {
    const folders = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("(")).map((d) => d.name);
    const pages = ["app/(workspace)", "app/(workspace)/(catalog)"].flatMap(folders);
    expect(pages.filter((p) => !FRAMED.includes(p))).toEqual([]);
  });

  it("get their headers in next.config.mjs, and Safari its own for Code", async () => {
    const [all, scripts, strictScripts, safari] = await config.headers!();
    expect(all.source).toBe(`/:page(${FRAMED.join("|")})/:path*`);
    expect(Object.fromEntries(all.headers.map((h) => [h.key, h.value]))).toEqual({
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
    });
    // Else the browser refuses every worker, and with them Python.
    expect([scripts.source, strictScripts.source]).toEqual(["/_next/static/:path*", "/_next/static/:path*"]);
    expect([scripts.headers[0].value, strictScripts.headers[0].value]).toEqual(["credentialless", "require-corp"]);
    expect(strictScripts.has).toEqual(safari.has);
    expect(safari.source).toBe("/code/:path*");
    expect(safari.has).toEqual([{ type: "header", key: "user-agent", value: STRICT_ONLY.source.slice(1, -1) }]);
    expect(safari.headers).toContainEqual({ key: "Cross-Origin-Embedder-Policy", value: "require-corp" });
  });

  it("do not take a word for a page", () => {
    expect(isFramed("/code?tab=x")).toBe(true);
    expect(isFramed("/news/abc")).toBe(true);
    expect(isFramed("/codex")).toBe(false);
    expect(isFramed("/")).toBe(false);
  });
});

describe("who only knows the strict protection", () => {
  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", true],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1", true],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", false],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0", false],
  ])("%s", (agent, strict) => {
    expect(STRICT_ONLY.test(agent)).toBe(strict);
  });
});

describe("a new document", () => {
  it("is never needed inside, so nothing that runs is lost", () => {
    for (const href of ["/code", "/code/a?task=b", "/chat", "/models/x", "/news", "/"]) expect(needsDocumentNav(href, "/chat", true), href).toBe(false);
  });

  it("is loaded once on the way in", () => {
    expect(needsDocumentNav("/chat", "/", false)).toBe(true);
    expect(needsDocumentNav("/cost?model=x", "/login", false)).toBe(true);
    expect(needsDocumentNav("/pricing", "/", false)).toBe(false);
  });

  it("is loaded for paying and signing in, where other companies' windows must work", () => {
    expect(needsDocumentNav("/pricing", "/chat", true)).toBe(true);
    expect(needsDocumentNav("/login?next=%2Fchat", "/news", true)).toBe(true);
  });

  it("is only for Code in a browser that never isolates the rest", () => {
    expect(needsDocumentNav("/news", "/chat", false)).toBe(false);
    expect(needsDocumentNav("/code", "/chat", false)).toBe(true);
    expect(needsDocumentNav("https://example.com", "/chat", false)).toBe(false);
  });
});

describe("navigateTo", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes through the router, or past it", () => {
    const push = vi.fn();
    const assign = vi.fn();
    vi.stubGlobal("window", { crossOriginIsolated: false, location: { pathname: "/chat", assign } });
    navigateTo("/news", push);
    navigateTo("/code", push);
    expect(push.mock.calls).toEqual([["/news"]]);
    expect(assign.mock.calls).toEqual([["/code"]]);
  });
});
