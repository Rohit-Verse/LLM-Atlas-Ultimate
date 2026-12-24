import { describe, expect, it } from "vitest";
import {
  atServer,
  canGoBack,
  canGoForward,
  currentPage,
  displayAddress,
  frameableFrom,
  goBack,
  goForward,
  isLocalUrl,
  unwrapTrackingLink,
  fallbackSearchUrl,
  normalizePath,
  parseAddress,
  pushPage,
  replacePage,
  resolveProjectLink,
  startHistory,
} from "./address";

describe("resolveProjectLink", () => {
  it("resolves a sibling page relative to the current one", () => {
    expect(resolveProjectLink("index.html", "about.html")).toEqual({
      kind: "project",
      path: "about.html",
      hash: "",
    });
    expect(resolveProjectLink("blog/post.html", "../index.html#top")).toEqual({
      kind: "project",
      path: "index.html",
      hash: "#top",
    });
    expect(resolveProjectLink("blog/post.html", "/contact.html?x=1")).toEqual({
      kind: "project",
      path: "contact.html",
      hash: "",
    });
  });

  it("treats a directory link as its index page", () => {
    expect(resolveProjectLink("index.html", "docs/")).toMatchObject({ path: "docs/index.html" });
    expect(resolveProjectLink("docs/a.html", "/")).toMatchObject({ path: "index.html" });
  });

  it("sends absolute links to the web and leaves fragments and other schemes alone", () => {
    expect(resolveProjectLink("index.html", "https://example.com/a")).toEqual({
      kind: "web",
      url: "https://example.com/a",
    });
    expect(resolveProjectLink("index.html", "//cdn.example.com/x")).toEqual({
      kind: "web",
      url: "https://cdn.example.com/x",
    });
    expect(resolveProjectLink("index.html", "#pricing")).toBeNull();
    expect(resolveProjectLink("index.html", "mailto:a@b.c")).toBeNull();
    expect(resolveProjectLink("index.html", "javascript:void(0)")).toBeNull();
  });
});

describe("parseAddress", () => {
  const files = ["index.html", "about.html", "src/App.jsx"];

  it("prefers a project file the input names", () => {
    expect(parseAddress("about.html", files)).toEqual({ kind: "project", path: "about.html", hash: "" });
    expect(parseAddress("/about.html#team", files)).toEqual({
      kind: "project",
      path: "about.html",
      hash: "#team",
    });
    expect(parseAddress("project:/index.html#/settings")).toEqual({
      kind: "project",
      path: "index.html",
      hash: "#/settings",
    });
  });

  it("turns hosts into URLs, http for the local machine", () => {
    expect(parseAddress("example.com")).toEqual({ kind: "web", url: "https://example.com/" });
    expect(parseAddress("docs.python.org/3/")).toEqual({ kind: "web", url: "https://docs.python.org/3/" });
    expect(parseAddress("localhost:5173")).toEqual({ kind: "web", url: "http://localhost:5173/" });
    expect(parseAddress("http://192.168.1.4:8080/x")).toEqual({
      kind: "web",
      url: "http://192.168.1.4:8080/x",
    });
  });

  it("searches for everything else", () => {
    expect(parseAddress("react hooks tutorial")).toEqual({ kind: "search", query: "react hooks tutorial" });
    expect(parseAddress("about.html")).toMatchObject({ kind: "web" }); // no project: a host-like word
    expect(parseAddress("   ")).toBeNull();
  });
});

describe("displayAddress", () => {
  it("shows a page of the project by its file, and gets there again from it", () => {
    const page = { kind: "project" as const, path: "blog/a.html", hash: "#x" };
    expect(displayAddress(page)).toBe("blog/a.html#x");
    expect(parseAddress(displayAddress(page), ["blog/a.html"])).toEqual(page);
  });
});

describe("normalizePath", () => {
  it("collapses dot segments", () => {
    expect(normalizePath("a/./b/../c.html")).toBe("a/c.html");
    expect(normalizePath("../../x")).toBe("x");
  });
});

describe("history", () => {
  const a = { kind: "project" as const, path: "index.html", hash: "" };
  const b = { kind: "project" as const, path: "about.html", hash: "" };
  const c = { kind: "web" as const, url: "https://example.com/" };

  it("goes back and forward, and a new page drops forward history", () => {
    let h = startHistory(a);
    h = pushPage(h, b);
    h = pushPage(h, c);
    expect(currentPage(h)).toEqual(c);
    h = goBack(goBack(h));
    expect(currentPage(h)).toEqual(a);
    expect(canGoBack(h)).toBe(false);
    expect(canGoForward(h)).toBe(true);
    h = goForward(h);
    expect(currentPage(h)).toEqual(b);
    h = pushPage(h, c);
    expect(h.entries).toHaveLength(3);
    expect(canGoForward(h)).toBe(false);
  });

  it("ignores a push of the page already shown and replaces in place", () => {
    let h = startHistory(a);
    expect(pushPage(h, { ...a })).toBe(h);
    h = replacePage(h, b);
    expect(h.entries).toEqual([b]);
  });

  it("is bounded", () => {
    let h = startHistory(a);
    for (let i = 0; i < 150; i++) h = pushPage(h, { kind: "project", path: "index.html", hash: `#${i}` });
    expect(h.entries.length).toBe(100);
    expect(h.index).toBe(99);
  });
});

describe("frameableFrom", () => {
  it("honours X-Frame-Options", () => {
    expect(frameableFrom({ xFrameOptions: "DENY" })).toBe(false);
    expect(frameableFrom({ xFrameOptions: "SAMEORIGIN" })).toBe(false);
    expect(frameableFrom({})).toBe(true);
  });

  it("lets frame-ancestors override X-Frame-Options", () => {
    expect(frameableFrom({ csp: "default-src 'self'; frame-ancestors *", xFrameOptions: "DENY" })).toBe(true);
    expect(frameableFrom({ csp: "frame-ancestors 'self' https://a.com" })).toBe(false);
    expect(frameableFrom({ csp: "frame-ancestors 'none'" })).toBe(false);
    expect(frameableFrom({ csp: "frame-ancestors *, frame-ancestors 'self'" })).toBe(false);
    expect(frameableFrom({ csp: "script-src 'self'" })).toBe(true);
  });
});

describe("isLocalUrl", () => {
  it("recognises the user's own machine and network", () => {
    expect(isLocalUrl("http://localhost:3000/")).toBe(true);
    expect(isLocalUrl("http://192.168.0.2/")).toBe(true);
    expect(isLocalUrl("http://app.localhost/")).toBe(true);
    expect(isLocalUrl("https://example.com/")).toBe(false);
  });
});

describe("search links", () => {
  it("unwraps Bing and DuckDuckGo click-tracking links", () => {
    const target = "https://react.dev/reference/react/useEffect";
    const b64 = btoa(target).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(unwrapTrackingLink(`https://www.bing.com/ck/a?!&&p=abc&u=a1${b64}&ntb=1`)).toBe(target);
    expect(unwrapTrackingLink(`https://duckduckgo.com/l/?uddg=${encodeURIComponent(target)}`)).toBe(target);
    expect(unwrapTrackingLink("https://example.com/a")).toBe("https://example.com/a");
    expect(unwrapTrackingLink("https://www.bing.com/ck/a?u=zz")).toBe("https://www.bing.com/ck/a?u=zz");
  });

  it("builds the fallback results URL", () => {
    expect(fallbackSearchUrl("a b&c")).toBe("https://www.bing.com/search?q=a%20b%26c");
  });
});

describe("a server of the project", () => {
  it("is what an address on this computer means, when it is one of its ports", () => {
    expect(atServer({ kind: "web", url: "http://localhost:5173/a?b=1#c" }, [5173])).toEqual({ kind: "server", port: 5173, path: "/a?b=1#c" });
    expect(atServer({ kind: "web", url: "http://localhost:8080/" }, [5173])).toMatchObject({ kind: "web" });
    expect(atServer({ kind: "web", url: "https://example.com:5173/" }, [5173])).toMatchObject({ kind: "web" });
  });
  it("has the address one would type", () => {
    expect(displayAddress({ kind: "server", port: 5173, path: "/" })).toBe("localhost:5173");
    expect(displayAddress({ kind: "server", port: 5173, path: "/a" })).toBe("localhost:5173/a");
  });
});
