import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Why this matters is told in `components/page/root.tsx`. */
const INSIDE_AN_ELEMENT = /<([a-z][\w.]*)\b(?:[^<>{}]|\{[^{}]*\})*>\s*\{children\}/;

/** Client components that are handed the children of a layout. */
const FRAMES = ["components/page/root.tsx", "components/workbench/frame.tsx", "components/shell/page-transition.tsx", "components/auth/auth-shell.tsx", "components/code/shell.tsx", "components/providers.tsx"];

const layouts = readdirSync("app", { recursive: true, encoding: "utf8" })
  .filter((f) => /(^|[\\/])layout\.tsx$/.test(f))
  .map((f) => join("app", f));

describe("the children of a layout", () => {
  it("knows what to look for", () => {
    expect('<main className="a">{children}</main>').toMatch(INSIDE_AN_ELEMENT);
    expect("<motion.div key={path} animate={now}>\n  {children}\n</motion.div>").toMatch(INSIDE_AN_ELEMENT);
    expect("<main>\n  <Content>{children}</Content>\n</main>").not.toMatch(INSIDE_AN_ELEMENT);
  });

  it.each([...layouts, ...FRAMES])("are never the first thing in an HTML element: %s", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(INSIDE_AN_ELEMENT);
  });
});
