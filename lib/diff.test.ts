import { describe, expect, it } from "vitest";
import { diffChunks, diffLines, diffStat } from "./diff";

const show = (a: string, b: string) =>
  diffLines(a, b).map((l) => `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`);

/** Rebuild both texts from a diff: the property that makes it a diff at all. */
function rebuild(a: string, b: string) {
  const lines = diffLines(a, b);
  expect(lines.filter((l) => l.type !== "add").map((l) => l.text).join("\n")).toBe(a);
  expect(lines.filter((l) => l.type !== "del").map((l) => l.text).join("\n")).toBe(b);
  expect(lines.filter((l) => l.oldNo !== null).map((l) => l.oldNo)).toEqual(a.split("\n").map((_, i) => i + 1));
  expect(lines.filter((l) => l.newNo !== null).map((l) => l.newNo)).toEqual(b.split("\n").map((_, i) => i + 1));
  return lines;
}

describe("diffLines", () => {
  it("shows a changed line between unchanged ones", () => {
    expect(show("a\nb\nc", "a\nB\nc")).toEqual([" a", "-b", "+B", " c"]);
  });

  it("handles nothing, everything and no change", () => {
    expect(show("a\nb", "a\nb")).toEqual([" a", " b"]);
    expect(diffStat(diffLines("", "x\ny"))).toEqual({ added: 2, removed: 1 });
    rebuild("", "");
    rebuild("one", "two");
  });

  it("finds the shortest edit", () => {
    const { added, removed } = diffStat(rebuild("a\nb\nc\na\nb\nb\na", "c\nb\na\nb\na\nc"));
    expect(added + removed).toBe(5);
  });

  it("rebuilds both sides for many small random edits", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let t = 0; t < 200; t++) {
      const make = () => Array.from({ length: rnd(14) }, () => "abcd"[rnd(4)]).join("\n");
      rebuild(make(), make());
    }
  });

  it("is quick on a large file with a few changes, and on two unrelated ones", () => {
    const big = Array.from({ length: 20_000 }, (_, i) => `line ${i}`);
    const next = [...big];
    next[10] = "changed near the top";
    next.splice(15_000, 2, "one line for two");
    const started = performance.now();
    expect(diffStat(rebuild(big.join("\n"), next.join("\n")))).toEqual({ added: 2, removed: 3 });
    rebuild(big.slice(0, 5_000).join("\n"), Array.from({ length: 5_000 }, (_, i) => `other ${i}`).join("\n"));
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe("diffChunks", () => {
  it("keeps three lines around a change and folds the rest", () => {
    const a = Array.from({ length: 30 }, (_, i) => `l${i}`);
    const b = [...a];
    b[15] = "new";
    const chunks = diffChunks(diffLines(a.join("\n"), b.join("\n")));
    expect(chunks.map((c) => [c.kind, c.lines.length])).toEqual([
      ["gap", 12],
      ["lines", 8],
      ["gap", 11],
    ]);
  });

  it("does not fold a gap of two lines", () => {
    const a = Array.from({ length: 12 }, (_, i) => `l${i}`);
    const b = [...a];
    b[1] = "x";
    b[10] = "y";
    expect(diffChunks(diffLines(a.join("\n"), b.join("\n"))).map((c) => c.kind)).toEqual(["lines"]);
  });
});
