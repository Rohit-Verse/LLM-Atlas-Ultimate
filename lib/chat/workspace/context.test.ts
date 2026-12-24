import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../types";
import { buildWorkspaceContext, openFileContext, withoutOldCode, WORKSPACE_CONTEXT_MAX_CHARS } from "./context";
import { tasksFrom } from "./tasks";
import type { WorkspaceFile } from "./types";

const file = (path: string, content: string): WorkspaceFile => ({ conversationId: "c1", path: `/workspace/${path}`, content, updatedAt: 1 });
const reply = (content: string): ChatMessage => ({ id: "r", role: "assistant", content, createdAt: 0 });
const fence = (path: string, code: string) => `\`\`\`html path="${path}"\n${code}\n\`\`\``;

describe("what the model is told about the files of a chat", () => {
  it("is nothing when there are none", () => {
    expect(buildWorkspaceContext({ files: [], tasks: [] })).toBe("");
  });

  it("leaves out a checklist that is ticked off", () => {
    const done = tasksFrom("c", [{ content: "Design", status: "completed" }]);
    expect(buildWorkspaceContext({ files: [], tasks: done })).toBe("");
  });

  it("is their names and sizes, which one is on screen, and the checklist", () => {
    const tasks = tasksFrom("c1", [{ content: "Design", status: "completed" }, { content: "Build", status: "pending" }]);
    const out = buildWorkspaceContext({ files: [file("styles.css", "a\nb"), file("index.html", "SECRET_TOKEN")], tasks }, "index.html");
    expect(out).toBe(["## The files of this chat", "- index.html (1 line), open on the person's screen", "- styles.css (2 lines)", "", "## Your checklist, 1 of 2 done", "1. [x] Design", "2. [ ] Build"].join("\n"));
    expect(out).not.toContain("SECRET_TOKEN");
  });

  // It goes along with every request, so it must not grow with the build.
  it("keeps its size with five hundred files and two hundred steps", () => {
    const files = Array.from({ length: 500 }, (_, i) => file(`some/deeply/nested/path/file-${String(i).padStart(4, "0")}.tsx`, "x\n".repeat(300)));
    const tasks = tasksFrom("c1", Array.from({ length: 200 }, (_, i) => ({ content: `Step ${i} with a fairly long description of what it does`, status: "pending" as const })));
    const out = buildWorkspaceContext({ files, tasks });
    expect(out.length).toBeLessThanOrEqual(WORKSPACE_CONTEXT_MAX_CHARS);
    expect(out).toContain("and 460 more");
  });
});

describe("the file on screen", () => {
  it("goes along whole, whatever fences it holds", () => {
    const out = openFileContext([file("notes.md", "# Notes\n```js\nx\n```")], "notes.md", []);
    expect(out).toBe("The text of notes.md as it is now:\n````\n# Notes\n```js\nx\n```\n````");
  });

  it("does not when it is in the conversation already, too long, empty or not there", () => {
    const page = file("index.html", "<p>one</p>");
    expect(openFileContext([page], "index.html", [reply(fence("index.html", "<p>one</p>"))])).toBe("");
    expect(openFileContext([page], "index.html", [reply(fence("index.html", "<p>older</p>"))])).toContain("<p>one</p>");
    expect(openFileContext([file("index.html", "x".repeat(20_000))], "index.html", [])).toBe("");
    expect(openFileContext([file("index.html", "  ")], "index.html", [])).toBe("");
    expect(openFileContext([page], "other.html", [])).toBe("");
    expect(openFileContext([page], undefined, [])).toBe("");
  });
});

describe("code in the conversation that is out of date", () => {
  it("is left out, and what is still so stays", () => {
    const history = [reply(`First.\n\n${fence("index.html", "<p>old</p>")}`), reply(`Then.\n\n${fence("about.html", "<p>same</p>")}`), { ...reply(fence("index.html", "<p>mine</p>")), role: "user" as const }];
    const out = withoutOldCode(history, [file("index.html", "<p>new</p>"), file("about.html", "<p>same</p>\n")]);
    expect(out[0].content).toBe("First.\n\n(index.html, as it was then. It was changed since.)");
    expect(out[1]).toBe(history[1]);
    expect(out[2]).toBe(history[2]);
  });

  it("stays when the file is gone: it is the only copy", () => {
    const history = [reply(fence("index.html", "<p>old</p>"))];
    expect(withoutOldCode(history, [])[0]).toBe(history[0]);
  });
});
