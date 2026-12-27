import { describe, expect, it } from "vitest";
import { splitHunks } from "@/lib/engine/changeset";
import { rowsOf, viewOf, whichLines, withoutPart } from "./view";

const text = (n: number, change: Record<number, string | null> = {}) =>
  Array.from({ length: n }, (_, i) => (i + 1 in change ? change[i + 1] : `line ${i + 1}`)).filter((l) => l !== null).join("\n");

describe("a file's change", () => {
  it("finds the same parts as the one who undoes them", () => {
    // Every distance between two changes, also those at which they are one part.
    for (let gap = 1; gap < 9; gap++) {
      const before = text(30);
      const after = text(30, { 5: "five", [5 + gap]: "other", 20: null });
      const view = viewOf({ path: "a", before, after });
      expect(view.parts, `gap ${gap}`).toHaveLength(splitHunks("a", before, after).length);
      for (const p of view.parts) expect(view.lines[p].type).not.toBe("ctx");
    }
  });

  it("puts back one part and leaves the other", () => {
    const change = { path: "a", before: text(30), after: text(30, { 5: "five", 20: "twenty" }) };
    expect(withoutPart(change, 0)).toBe(text(30, { 20: "twenty" }));
    expect(withoutPart(change, 1)).toBe(text(30, { 5: "five" }));
  });

  it("shows a new file as all new, and one that is gone as all gone", () => {
    expect(viewOf({ path: "a", before: null, after: "x\ny\n" })).toMatchObject({ added: 2, removed: 0, parts: [] });
    expect(viewOf({ path: "a", before: "x", after: null })).toMatchObject({ added: 0, removed: 1, parts: [] });
    expect(viewOf({ path: "a", before: null, after: "" }).lines).toEqual([]);
  });
});

describe("its rows", () => {
  const { lines } = viewOf({ path: "a", before: text(40), after: text(40, { 20: "new", 21: "newer" }) });

  it("leaves out what is far from a change until it is asked for", () => {
    const rows = rowsOf(lines, false, new Set());
    expect(rows.filter((r) => r.kind === "gap")).toHaveLength(2);
    expect(rowsOf(lines, false, new Set([0])).filter((r) => r.kind === "gap")).toHaveLength(1);
  });

  it("puts old and new beside each other", () => {
    const pairs = rowsOf(lines, true, new Set()).flatMap((r) => (r.kind === "line" && r.left !== r.right ? [[lines[r.left!].text, lines[r.right!].text]] : []));
    expect(pairs).toEqual([["line 20", "new"], ["line 21", "newer"]]);
  });

  it("says which lines are meant", () => {
    expect(whichLines([{ type: "ctx", text: "", oldNo: 4, newNo: 5 }])).toBe("line 5");
    expect(whichLines(lines.slice(18, 24))).toMatch(/^lines \d+ to \d+$/);
    expect(whichLines([{ type: "del", text: "", oldNo: 4, newNo: null }])).toBe("line 4 as it was");
  });
});
