import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RULES, closestPair, contrast, withoutComments } from "./rules";
import stillOld from "./still-old.json";

const ROOT = path.resolve(__dirname, "../..");
/** Drawn outside the page, where the theme does not reach: a logo's own colours, a shared picture. */
const EXEMPT = /opengraph-image|apple-icon|provider-icon|brand-icon|\.test\.tsx$/;

function* files(dir: string): Generator<string> {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) yield* files(p);
    else if (e.name.endsWith(".tsx") && !EXEMPT.test(p)) yield p;
  }
}

/** `still-old.json` lists files from before the redesign. It may only get shorter. */
const old = stillOld as Record<string, string[]>;

const broken: Record<string, string[]> = Object.fromEntries(RULES.map((r) => [r.id, []]));
for (const f of [...files("app"), ...files("components")]) {
  const source = withoutComments(fs.readFileSync(path.join(ROOT, f), "utf8"));
  for (const r of RULES) if (r.test(source)) broken[r.id].push(f);
}
if (process.env.DESIGN_RULES === "shorten") {
  const next = Object.fromEntries(RULES.map((r) => [r.id, (old[r.id] ?? broken[r.id]).filter((f) => broken[r.id].includes(f))]));
  fs.writeFileSync(path.join(__dirname, "still-old.json"), `${JSON.stringify(next, null, 2)}\n`);
}

describe("design rules", () => {
  it.each(RULES)("$id: $instead", ({ id }) => {
    const allowed = new Set(old[id] ?? []);
    expect(broken[id].filter((f) => !allowed.has(f))).toEqual([]);
  });

  it("has no entry for a file that is already clean", () => {
    // Run with DESIGN_RULES=shorten to take them out.
    const done = Object.entries(old).flatMap(([id, list]) => list.filter((f) => !broken[id]?.includes(f)).map((f) => `${id}: ${f}`));
    expect(process.env.DESIGN_RULES === "shorten" ? [] : done).toEqual([]);
  });

  it("finds what it looks for", () => {
    const caught = (s: string) => RULES.filter((r) => r.test(withoutComments(s))).map((r) => r.id);
    expect(caught(`<p className="text-xs uppercase">`)).toEqual(["capitals"]);
    expect(caught(`<p className="bg-[#fff]">`)).toEqual(["stray-colour"]);
    expect(caught(`<a href="#top" id="a">See &#8217;`)).toEqual([]);
    expect(caught(`<h3 className="font-display text-lg">`)).toEqual(["small-serif"]);
    expect(caught(`{a} · {b}`)).toEqual(["dots"]);
    expect(caught(`Open the model →</a>`)).toEqual(["arrows"]);
    expect(caught(`// uppercase · fine`)).toEqual([]);
    expect(caught(`<h1 className="font-display text-headline">Models</h1>`)).toEqual([]);
  });
});

describe("chart colours", () => {
  const css = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
  const themes = { light: css.slice(css.indexOf(":root {"), css.indexOf(".dark {")), dark: css.slice(css.indexOf(".dark {")) };
  const read = (theme: string, name: string) => {
    const rgb = new RegExp(`--${name}:\\s*(\\d+) (\\d+) (\\d+)`).exec(theme)!.slice(1).map(Number);
    return `#${rgb.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  };

  it.each(Object.entries(themes))("can be told apart by everyone in the %s theme", (_name, theme) => {
    const series = [1, 2, 3, 4].map((n) => read(theme, `chart-${n}`));
    const worst = closestPair(series);
    expect(worst.distance, `${worst.pair} to eyes with ${worst.eyes}`).toBeGreaterThanOrEqual(8);
    for (const ground of ["background", "surface"]) for (const c of series) expect(contrast(c, read(theme, ground)), `${c} on ${ground}`).toBeGreaterThanOrEqual(3);
  });

  it.each(Object.entries(themes))("text can be read in the %s theme", (_name, theme) => {
    for (const ink of ["foreground", "soft-foreground", "muted-foreground", "faint-foreground", "action", "danger", "success", "warning"])
      for (const ground of ["background", "surface"]) expect(contrast(read(theme, ink), read(theme, ground)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(read(theme, "action"), read(theme, "action-foreground"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(read(theme, "action-hover"), read(theme, "action-foreground"))).toBeGreaterThanOrEqual(4.5);
  });
});
