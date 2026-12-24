import { describe, expect, it, vi } from "vitest";
import { packagesFor, tidyError, whyNot } from "@/lib/python/execute";
import { readTree, runScript, CWD } from "./script";

/** A Python that keeps files, and does what `run` says when a script is run. */
function python({ run = () => undefined, missing = [], cannot = [] }: { run?: (code: string, py: ReturnType<typeof python>) => unknown; missing?: string[]; cannot?: string[] } = {}) {
  const files = new Map<string, Uint8Array>();
  const asked: string[] = [];
  let say: ((s: string) => void) | undefined;
  const enc = (d: string | Uint8Array) => (typeof d === "string" ? new TextEncoder().encode(d) : d);
  const helpers: Record<string, unknown> = {
    missing: () => ({ toJs: () => missing, destroy() {} }),
    fresh: vi.fn(),
    figures: vi.fn(),
    install: async (name: string) => {
      asked.push(name);
      if (cannot.includes(name)) throw new Error("ValueError: Can't fetch metadata for 'nowhere'. Please make sure you have entered a correct package name.");
    },
  };
  const py = {
    files,
    asked,
    helpers,
    print: (s: string) => say?.(s),
    FS: {
      mkdirTree() {},
      chdir() {},
      readdir: (dir: string) => [".", "..", ...new Set([...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1).split("/")[0]))],
      stat: (p: string) => (files.has(p) ? { mode: 1, size: files.get(p)!.length, mtime: 0 } : { mode: 2, size: 0 }),
      isDir: (mode: number) => mode === 2,
      unlink: (p: string) => files.delete(p),
      writeFile: (p: string, d: string | Uint8Array) => void files.set(p, enc(d)),
      readFile: (p: string, o?: { encoding: string }) => (o ? new TextDecoder().decode(files.get(p)) : files.get(p)),
    },
    globals: { get: () => () => ({ get: (name: string) => helpers[name] }) },
    runPython() {},
    loadPackagesFromImports: async () => {},
    loadPackage: async () => {},
    setStdout: (o?: { batched: (s: string) => void }) => void (say = o?.batched),
    setStderr() {},
    runPythonAsync: async (code: string) => run(code, py as never),
  };
  return py;
}

describe("a Python run", () => {
  it("has the files of the chat in place and gives back what it wrote", async () => {
    const py = python({
      run: (_, p) => {
        p.print(`read ${p.FS.readFile(`${CWD}/data/sales.csv`, { encoding: "utf8" })}`);
        p.FS.writeFile(`${CWD}/total.txt`, "42");
        p.FS.writeFile(`${CWD}/book.xlsx`, new Uint8Array([1, 2]));
        return 42;
      },
    });
    const chunks: string[] = [];
    const out = await runScript(py, { code: "x", mount: [{ path: "data/sales.csv", blob: new Blob(["a,b"]) }, { path: "notes.md", text: "hi" }], onChunk: (c) => chunks.push(c) });
    expect(out.output).toBe("read a,b\n42\n");
    expect(chunks).toEqual(["read a,b\n", "42\n"]);
    expect(out.files.toSorted((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "book.xlsx", bytes: new Uint8Array([1, 2]) },
      { path: "total.txt", text: "42" },
    ]);
    expect(out.error).toBeUndefined();
  });

  it("starts from the chat's files, not from what the last one left", async () => {
    const py = python();
    py.FS.writeFile(`${CWD}/old.txt`, "left over");
    const out = await runScript(py, { code: "x", mount: [{ path: "a.txt", text: "1" }] });
    expect(readTree(py).map((f) => f.path)).toEqual(["a.txt"]);
    expect(out.files).toEqual([]);
  });

  it("installs what the script imports, under the name it is fetched by", async () => {
    const py = python({ missing: ["docx", "nowhere"], cannot: ["nowhere"] });
    const out = await runScript(py, { code: "import docx, nowhere", mount: [] });
    expect(py.asked).toEqual(["python-docx", "nowhere"]);
    expect(out.installed).toEqual(["python-docx"]);
    expect(out.skippedNote).toBe("Could not be installed: nowhere (PyPI has no package of that name).");
  });

  it("installs what turns up missing on the way, and starts again", async () => {
    let runs = 0;
    const py = python({
      run: (_, p) => {
        p.print("begins");
        if (!runs++) throw new Error("ModuleNotFoundError: No module named 'openpyxl'");
        return undefined;
      },
    });
    const out = await runScript(py, { code: "df.to_x()", mount: [] });
    expect(runs).toBe(2);
    expect(out).toMatchObject({ output: "begins\n", error: undefined, installed: ["openpyxl"] });
  });

  it("says what went wrong, without the frames of what runs it", async () => {
    const trace = 'Traceback (most recent call last):\n  File "/lib/python313.zip/_pyodide/_base.py", line 523, in eval_code\n    .run()\n  File "<exec>", line 2, in <module>\nZeroDivisionError: division by zero\n';
    const py = python({
      run: () => {
        throw Object.assign(new Error(trace), { name: "PythonError" });
      },
    });
    const out = await runScript(py, { code: "1/0", mount: [] });
    expect(out.error).toBe('Traceback (most recent call last):\n  File "<exec>", line 2, in <module>\nZeroDivisionError: division by zero');
  });

  it("stops before it begins when it is no longer wanted", async () => {
    await expect(runScript(python(), { code: "x", mount: [], aborted: () => true })).rejects.toThrow("Aborted");
  });

  it("says which file is too large to be opened", async () => {
    const huge = { size: 40 * 1024 * 1024 } as Blob;
    expect((await runScript(python(), { code: "x", mount: [{ path: "film.mov", blob: huge }] })).skippedNote).toContain("film.mov");
  });

  it("keeps the pictures a script would have shown in a window", async () => {
    const py = python();
    await runScript(py, { code: "import matplotlib.pyplot as plt\nplt.show()", mount: [] });
    expect(py.helpers.figures).toHaveBeenCalled();
  });
});

describe("what a script needs", () => {
  it("includes what it does not import by name", () => {
    expect(packagesFor("df.to_excel('a.xlsx')", [])).toEqual(["openpyxl"]);
    expect(packagesFor("pd.read_excel('old.xls')", ["PIL"])).toEqual(["pillow", "openpyxl", "xlrd"]);
    expect(packagesFor("print(1)", [], ["docx"])).toEqual(["python-docx"]);
  });
});

describe("whyNot", () => {
  it("says what stands in the way", () => {
    expect(whyNot("PythonError: Traceback\nValueError: Can't find a pure Python 3 wheel for: 'psycopg2'.\nSee: https://pyodide.org")).toContain("compiled parts");
    expect(whyNot("TypeError: Failed to fetch")).toBe("PyPI could not be reached");
    expect(whyNot("PythonError: Traceback\nRuntimeError: something else\n")).toBe("something else");
  });
});

describe("tidyError", () => {
  it("leaves a message without a traceback alone", () => {
    expect(tidyError("PythonError: SyntaxError: invalid syntax\n")).toBe("SyntaxError: invalid syntax");
  });
});
