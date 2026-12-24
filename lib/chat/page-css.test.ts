import { describe, expect, it } from "vitest";
import { pageCss, pageNotes, standInFor, styleTag } from "./page-css";

const css = (path: string, files: Record<string, string>) => {
  const notes = pageNotes();
  return { out: pageCss(path, files[path], new Map(Object.entries(files)), notes), notes };
};

describe("the styles of a page", () => {
  it("have what they import in them, once each way round", () => {
    const { out } = css("a.css", { "a.css": `@import "b.css";\n@import url('c.css') screen and (min-width: 1px);\np{}`, "b.css": `@import url(a.css);b{}`, "c.css": "c{}" });
    expect(out.replace(/\s+/g, " ").trim()).toBe("b{} @media screen and (min-width: 1px) { c{} } p{}");
  });

  it("load their fonts from here, whatever comes in the address", () => {
    const { out, notes } = css("a.css", { "a.css": `@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap');p{}` });
    expect(out).toBe("p{}");
    expect([...notes.runtime]).toEqual(["font-inter.js"]);
  });

  it("say what is missing", () => {
    const { notes } = css("a.css", { "a.css": `@import "gone.css";@import "https://example.com/x.css";` });
    expect([...notes.warnings]).toEqual([expect.stringContaining("a.css uses the stylesheet gone.css, which does not exist yet"), expect.stringContaining("a.css loads the stylesheet https://example.com/x.css")]);
  });

  it("show the pictures of the project, and one of ours for those from the web", () => {
    const { out } = css("css/a.css", { "css/a.css": `a{background:url(../i.svg)}b{background:url('https://x.y/z.jpg')}c{background:url("data:x")}d{mask:url(#m)}e{src:url(f.woff2)}`, "i.svg": "<svg/>" });
    expect(out).toContain(`a{background:url("data:image/svg+xml,%3Csvg%2F%3E")}`);
    expect(out).toContain(`b{background:url("${standInFor("https://x.y/z.jpg")}")}`);
    expect(out).toContain(`c{background:url("data:x")}d{mask:url(#m)}e{src:url(f.woff2)}`);
  });

  it("cannot end their own tag", () => {
    expect(styleTag("a{content:'</style><script>'}", "a.css")).toBe(`<style data-from="a.css">\na{content:'<\\/style><script>'}\n</style>`);
    expect(styleTag("@tailwind base;", "a.css")).toContain('type="text/tailwindcss"');
  });
});

describe("a picture in the place of one from the web", () => {
  it("is the same for the same address, fits any quotes, and knows people", () => {
    const hills = standInFor("https://images.unsplash.com/photo-1");
    expect(standInFor("https://images.unsplash.com/photo-1")).toBe(hills);
    expect(standInFor("https://images.unsplash.com/photo-2")).not.toBe(hills);
    expect(hills).not.toMatch(/["'()\s{}]|%7Bh/);
    expect(decodeURIComponent(standInFor("https://i.pravatar.cc/150"))).toContain('viewBox="0 0 100 100"');
  });
});
