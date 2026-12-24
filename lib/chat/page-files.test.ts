import { describe, expect, it } from "vitest";
import { isHtmlEntry, isProjectPath, resolveRelative, resolveSpecifier } from "./page-files";

const files = (...paths: string[]) => new Map(paths.map((p) => [p, ""]));

describe("an address inside a project", () => {
  it("is seen from the folder of the file it stands in", () => {
    expect(["./Nav", "../Nav", "../../Nav", "./a/../b"].map((s) => resolveRelative("src/pages/Home.jsx", s))).toEqual(["src/pages/Nav", "src/Nav", "Nav", "src/pages/b"]);
  });

  it("may leave out the extension, or name a folder", () => {
    const f = files("src/Nav.jsx", "src/util/index.ts", "src/data.json");
    expect(["./Nav", "./Nav.jsx", "./util", "./data", "./Nope"].map((s) => resolveSpecifier("src/App.jsx", s, f))).toEqual(["src/Nav.jsx", "src/Nav.jsx", "src/util/index.ts", "src/data.json", null]);
  });

  it("may start at the root, with or without the folder templates keep things in", () => {
    const f = files("src/main.jsx", "public/logo.svg", "components/Card.tsx");
    expect(["/src/main.jsx", "/logo.svg", "@/main", "@/components/Card", "/logo.svg?v=2"].map((s) => resolveSpecifier("index.html", s, f))).toEqual(["src/main.jsx", "public/logo.svg", "src/main.jsx", "components/Card.tsx", "public/logo.svg"]);
  });

  it("is found for a project in a folder of its own", () => {
    expect(resolveSpecifier("site/index.html", "/src/main.js", files("site/src/main.js"))).toBe("site/src/main.js");
  });

  it("means the TypeScript file by the name it will have", () => {
    expect(resolveSpecifier("a.ts", "./b.js", files("b.ts"))).toBe("b.ts");
  });

  it("is not a package, and not an address of the web", () => {
    const f = files("react.js", "example.com/x.js");
    for (const s of ["react", "@scope/x", "//example.com/x.js", "https://example.com/x.js"]) {
      expect(isProjectPath(s), s).toBe(false);
      expect(resolveSpecifier("a.js", s, f), s).toBeNull();
    }
  });

  it("is a page by its ending", () => {
    expect(["index.html", "a.HTM", "App.jsx"].map(isHtmlEntry)).toEqual([true, true, false]);
  });
});
