import { describe, expect, it } from "vitest";
import { toRelativePath, toWorkspacePath } from "./fs";

describe("toWorkspacePath", () => {
  it("makes a relative path absolute, and leaves an absolute one", () => {
    expect(toWorkspacePath("index.html")).toBe("/workspace/index.html");
    expect(toWorkspacePath("src/App.jsx")).toBe("/workspace/src/App.jsx");
    expect(toWorkspacePath("/workspace/a.css")).toBe("/workspace/a.css");
  });

  // A stray word in a fence must not become a file.
  it.each(["", "   ", "/etc/passwd", "../escape", "a/../b", "has space.html", "http://x/y", "a//b", `${"a".repeat(250)}.html`])("rejects %j", (bad) => {
    expect(toWorkspacePath(bad)).toBeNull();
  });

  it("is undone by toRelativePath", () => {
    expect(toRelativePath(toWorkspacePath("src/App.jsx")!)).toBe("src/App.jsx");
    expect(toRelativePath("src/App.jsx")).toBe("src/App.jsx");
  });
});
