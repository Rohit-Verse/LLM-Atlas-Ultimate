import { describe, expect, it } from "vitest";
import { withHiddenImports } from "./execute";

describe("what a script imports without saying so", () => {
  it("counts what it asks after by name", () => {
    const code = 'import importlib\nfor mod in ["openpyxl", "pandas"]:\n    importlib.import_module(mod)';
    expect(withHiddenImports(code)).toBe(`${code}\nimport openpyxl\nimport pandas`);
    expect(withHiddenImports('importlib.util.find_spec("docx")')).toContain("import docx");
  });

  it("counts what a file it runs imports", () => {
    const read = (path: string) => (path === "make.py" ? "import pandas as pd" : null);
    expect(withHiddenImports('import runpy\nrunpy.run_path("make.py", run_name="__main__")', read)).toContain("import pandas as pd");
    expect(withHiddenImports("exec(open('gone.py').read())", read)).not.toContain("pandas");
  });

  it("leaves words alone that are only words", () => {
    const code = 'print("pandas")';
    expect(withHiddenImports(code)).toBe(code);
    expect(withHiddenImports('__import__("os"); print("bears")')).toBe('__import__("os"); print("bears")');
  });
});
