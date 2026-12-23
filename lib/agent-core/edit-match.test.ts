import { describe, expect, it } from "vitest";
import { applyEditTo, nearestText, stripLineNumbers } from "./edit-match";

const FILE = `function a() {
  if (x) {
    return 1;
  }
  return 2;
}
`;
const apply = (old_string: string, new_string: string, replace_all?: boolean, src = FILE) =>
  applyEditTo(src, { old_string, new_string, replace_all }, "a.js");

describe("applyEditTo", () => {
  it("replaces exact text, once", () => {
    const r = apply("return 2;", "return 3;");
    expect(r).toMatchObject({ ok: true, count: 1, how: "exact" });
    expect(r.ok && r.content).toContain("return 3;");
  });

  it("keeps $ patterns in the replacement literal", () => {
    const r = apply("return 2;", "return `$&$1`;");
    expect(r.ok && r.content).toContain("return `$&$1`;");
  });

  it("refuses text that appears twice, naming the lines", () => {
    const r = apply("return", "yield");
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toContain("2 times in a.js (lines 3, 5)");
    expect(apply("return", "yield", true)).toMatchObject({ ok: true, count: 2 });
  });

  it("matches across curly quotes and odd spaces", () => {
    const src = "const s = “it’s”;\u00a0// ok\n";
    const r = applyEditTo(src, { old_string: `const s = "it's"; // ok`, new_string: "const s = 1;" }, "a.js");
    expect(r).toMatchObject({ ok: true, how: "punctuation", content: "const s = 1;\n" });
  });

  it("ignores trailing whitespace on whole lines", () => {
    const r = applyEditTo("a = 1;  \nb = 2;\n", { old_string: "a = 1;\nb = 2;", new_string: "a = 9;" }, "a.js");
    expect(r).toMatchObject({ ok: true, how: "whitespace", content: "a = 9;\n" });
  });

  it("shifts the replacement to the file's indentation", () => {
    const r = apply("if (x) {\n  return 1;\n}", "if (y) {\n  log();\n  return 1;\n}");
    expect(r).toMatchObject({ ok: true, how: "indentation" });
    expect(r.ok && r.content).toBe(FILE.replace("  if (x) {\n", "  if (y) {\n    log();\n"));
  });

  it("does not accept an indentation change that is not uniform", () => {
    expect(apply("if (x) {\nreturn 1;\n}", "x").ok).toBe(false);
  });

  it("strips line numbers copied from a listing", () => {
    expect(stripLineNumbers("   3\t    return 1;\n   4\t  }")).toBe("    return 1;\n  }");
    expect(stripLineNumbers("3 apples\nand more")).toBeNull();
    const r = apply("   3\t    return 1;", "   3\t    return 7;");
    expect(r).toMatchObject({ ok: true, how: "line numbers" });
    expect(r.ok && r.content).toContain("    return 7;");
  });

  it("keeps Windows line endings", () => {
    const r = applyEditTo("a\r\nb\r\nc\r\n", { old_string: "a\nb", new_string: "x\ny" }, "a.txt");
    expect(r).toMatchObject({ ok: true, content: "x\r\ny\r\nc\r\n" });
  });

  it("deletes whole lines when the replacement is empty", () => {
    const r = apply("  if (x) {\n    return 1;\n  }\n", "");
    expect(r.ok && r.content).toBe("function a() {\n  return 2;\n}\n");
  });

  it("shows the closest text instead of applying a merely similar edit", () => {
    const r = apply("  if (xx) {\n    return 11;\n  }", "z");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/closest text is at lines 1-5/);
    expect(!r.ok && r.error).toContain("   3\t    return 1;");
  });

  it("notices an edit that was already made", () => {
    const r = apply("const missing = true;", "function a() {\n  if (x) {");
    expect(!r.ok && r.error).toContain("already there at line 1");
  });

  it("says so when nothing is close", () => {
    expect(nearestText(FILE, "SELECT * FROM users WHERE id = 7")).toBeNull();
    const r = apply("SELECT * FROM users WHERE id = 7", "z");
    expect(!r.ok && r.error).toContain("Nothing in the file is close to it");
  });

  it("refuses an empty or unchanged edit", () => {
    expect(apply("", "x")).toMatchObject({ ok: false });
    expect(apply("a", "a")).toMatchObject({ ok: false });
  });
});
