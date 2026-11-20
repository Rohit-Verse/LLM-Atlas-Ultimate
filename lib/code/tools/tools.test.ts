import { describe, expect, it } from "vitest";
import { createMemoryWorkspace } from "../workspace";
import { matchGlob, expandBraces } from "./glob";
import { applyEdit, numberLines, runCodeTool, type CodeToolContext } from "./index";
import { ShellManager } from "./shells";

function ctx(files: Record<string, string>, over: Partial<CodeToolContext> = {}): CodeToolContext {
  const ws = createMemoryWorkspace(files);
  let n = 0;
  return {
    ws,
    shells: new ShellManager(() => ws),
    seen: new Set(),
    memoryShown: new Set(),
    uid: () => `id${++n}`,
    ...over,
  };
}

const run = (c: CodeToolContext, name: string, args: unknown) => runCodeTool(name, JSON.stringify(args), c);

describe("glob", () => {
  it("matches segments, depth and alternatives", () => {
    expect(matchGlob("*.ts", "src/deep/a.ts")).toBe(true);
    expect(matchGlob("src/*.ts", "src/deep/a.ts")).toBe(false);
    expect(matchGlob("src/**/*.ts", "src/a.ts")).toBe(true);
    expect(matchGlob("src/**/*.ts", "src/x/y/a.ts")).toBe(true);
    expect(matchGlob("**/*.{js,jsx}", "a/b.jsx")).toBe(true);
    expect(matchGlob("test?.js", "test1.js")).toBe(true);
    expect(matchGlob("[ab].js", "c.js")).toBe(false);
    expect(expandBraces("a.{x,{y,z}}")).toEqual(["a.x", "a.y", "a.z"]);
  });
});

describe("read_file", () => {
  it("numbers lines and reads a range", async () => {
    const c = ctx({ "a.txt": "one\ntwo\nthree\nfour\n" });
    const all = await run(c, "read_file", { path: "a.txt" });
    expect(all.result).toBe("   1\tone\n   2\ttwo\n   3\tthree\n   4\tfour");
    const part = await run(c, "read_file", { path: "./a.txt", offset: 2, limit: 2 });
    expect(part.result).toContain("   2\ttwo\n   3\tthree");
    expect(part.result).toContain("lines 2-3 of 4");
    expect(numberLines("x", 1, 10).total).toBe(1);
  });

  it("brings a directory's ATLAS.md along on the first read there, once", async () => {
    const c = ctx({ "pkg/ATLAS.md": "Use tabs here.", "pkg/a.js": "x", "pkg/b.js": "y" });
    expect((await run(c, "read_file", { path: "pkg/a.js" })).result).toContain("Use tabs here.");
    expect((await run(c, "read_file", { path: "pkg/b.js" })).result).not.toContain("Use tabs here.");
  });

  it("refuses binary files and paths outside the project", async () => {
    const c = ctx({});
    expect((await run(c, "read_file", { path: "logo.png" })).isError).toBe(true);
    expect((await run(c, "read_file", { path: "../secret" })).result).toContain("..");
  });
});

describe("editing", () => {
  it("refuses to overwrite or edit a file the agent has not read", async () => {
    const c = ctx({ "a.js": "const a = 1;\n" });
    expect((await run(c, "write_file", { path: "a.js", content: "x" })).isError).toBe(true);
    expect((await run(c, "edit_file", { path: "a.js", old_string: "1", new_string: "2" })).isError).toBe(true);
    await run(c, "read_file", { path: "a.js" });
    const r = await run(c, "edit_file", { path: "a.js", old_string: "1", new_string: "2" });
    expect(r.isError).toBeFalsy();
    expect(r.changes?.[0]).toMatchObject({ path: "a.js", before: "const a = 1;\n", after: "const a = 2;\n" });
  });

  it("creates new files without a read", async () => {
    const c = ctx({});
    const r = await run(c, "write_file", { path: "src/new.ts", content: "export {}\n" });
    expect(r.changes?.[0]).toMatchObject({ before: null, tool: "write_file" });
    expect(await c.ws.readFile("src/new.ts")).toBe("export {}\n");
  });

  it("explains a miss, a duplicate, and copied line numbers", () => {
    expect(applyEdit("a a", { old_string: "a", new_string: "b" }, "f")).toMatchObject({ ok: false });
    expect(applyEdit("a a", { old_string: "a", new_string: "b", replace_all: true }, "f")).toMatchObject({
      ok: true,
      content: "b b",
    });
    const miss = applyEdit("x", { old_string: "   1\tx", new_string: "y" }, "f");
    expect(miss.ok === false && miss.error).toContain("line-number");
    // `$&` in the replacement is literal text, not a regex back-reference.
    expect(applyEdit("a", { old_string: "a", new_string: "$&$&" }, "f")).toMatchObject({ content: "$&$&" });
  });

  it("applies multi_edit atomically", async () => {
    const c = ctx({ "a.js": "let x = 1;\nlet y = 2;\n" });
    await run(c, "read_file", { path: "a.js" });
    const bad = await run(c, "multi_edit", {
      path: "a.js",
      edits: [
        { old_string: "x = 1", new_string: "x = 10" },
        { old_string: "nope", new_string: "z" },
      ],
    });
    expect(bad.isError).toBe(true);
    expect(bad.result).toContain("Edit 2 of 2");
    expect(await c.ws.readFile("a.js")).toBe("let x = 1;\nlet y = 2;\n");
    const ok = await run(c, "multi_edit", {
      path: "a.js",
      edits: [
        { old_string: "x = 1", new_string: "x = 10" },
        { old_string: "x = 10;\nlet y = 2", new_string: "x = 10;\nlet y = 20" },
      ],
    });
    expect(ok.isError).toBeFalsy();
    expect(await c.ws.readFile("a.js")).toBe("let x = 10;\nlet y = 20;\n");
  });

  it("blocks a secret the edit introduces", async () => {
    const c = ctx({});
    const r = await run(c, "write_file", { path: "config.js", content: 'const k = "sk-ant-api03-' + "a".repeat(90) + '";' });
    expect(r.isError).toBe(true);
  });
});

describe("search", () => {
  const files = {
    "src/a.ts": "export function alpha() {}\nconst beta = 2;\n",
    "src/b.ts": "import { alpha } from './a';\nalpha();\n",
    "README.md": "Alpha project\n",
    "node_modules/x/index.js": "alpha",
  };

  it("globs within a directory", async () => {
    const c = ctx(files);
    expect((await run(c, "glob", { pattern: "*.ts" })).result).toBe("src/a.ts\nsrc/b.ts");
    expect((await run(c, "glob", { pattern: "a.ts", path: "src" })).result).toBe("src/a.ts");
    expect((await run(c, "glob", { pattern: "*.py" })).result).toContain("No files");
  });

  it("greps files, lines with context, and counts", async () => {
    const c = ctx(files);
    expect((await run(c, "grep", { pattern: "alpha" })).result).toBe("src/a.ts\nsrc/b.ts");
    expect((await run(c, "grep", { pattern: "alpha", case_insensitive: true })).result).toContain("README.md");
    const content = await run(c, "grep", { pattern: "beta", output_mode: "content", context: 1 });
    expect(content.result).toBe("src/a.ts:1- export function alpha() {}\nsrc/a.ts:2: const beta = 2;\nsrc/a.ts:3- ");
    expect((await run(c, "grep", { pattern: "alpha", output_mode: "count", glob: "*.ts" })).result).toBe(
      "src/a.ts:1\nsrc/b.ts:2",
    );
    expect((await run(c, "grep", { pattern: "(" })).isError).toBe(true);
  });
});

describe("shell", () => {
  it("runs in the background, reports new output only, and stops", async () => {
    let emit: (s: string) => void = () => {};
    let resolveExit: (n: number) => void = () => {};
    const c = ctx({});
    c.ws.spawn = async (_cmd, onChunk) => {
      emit = onChunk;
      return { exit: new Promise<number>((r) => (resolveExit = r)), kill: () => resolveExit(143) };
    };
    const started = await run(c, "bash", { command: "npm run dev", run_in_background: true });
    expect(started.result).toContain("bg-1");
    emit("ready on 5173\n");
    expect((await run(c, "bash_output", { shell_id: "bg-1" })).result).toContain("ready on 5173");
    expect((await run(c, "bash_output", { shell_id: "bg-1" })).result).toContain("(no new output)");
    expect((await run(c, "kill_shell", { shell_id: "bg-1" })).result).toContain("stopped");
    expect((await run(c, "bash_output", { shell_id: "bg-1" })).result).toContain("killed");
  });

  it("says when the runtime is missing", async () => {
    const r = await run(ctx({}), "bash", { command: "node -v" });
    expect(r.isError).toBe(true);
    expect(r.result).toContain("exit code 127");
  });
});
