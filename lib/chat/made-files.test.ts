import { describe, expect, it } from "vitest";
import type { MessagePart } from "@/lib/agent-core/types";
import { filesInText, growingFiles, madeFiles, mayHoldFiles, textFiles, toolFiles, workedOn } from "./made-files";
import type { ChatMessage } from "./types";

const call = (args: object | string, status = "done", id = "t"): MessagePart =>
  ({ type: "tool", id, name: "workspace", arguments: typeof args === "string" ? args : JSON.stringify(args), status }) as MessagePart;
const said = (text: string): MessagePart => ({ type: "text", text });
const reply = (over: Partial<ChatMessage>): ChatMessage => ({ id: "r", role: "assistant", content: "", createdAt: 0, ...over });
const create = (path: string, file_text = "x") => ({ command: "create", path, file_text });

describe("what a reply made", () => {
  it("counts what its tool wrote, by the name it has in the end", () => {
    const parts = [
      call(create("/workspace/index.html")),
      call({ command: "view", path: "readme.md" }),
      call({ command: "str_replace", path: "app.js", old_str: "a", new_str: "b" }),
      call(create("old.css")),
      call({ command: "rename", old_path: "old.css", new_path: "css/main.css" }),
      call(create("scratch.txt")),
      call({ command: "delete", path: "scratch.txt" }),
      call(create("failed.html"), "error"),
      call(create("../outside.html")),
    ];
    expect(toolFiles(parts)).toEqual(["index.html", "app.js", "css/main.css"]);
  });

  it("counts what a script wrote, whether or not it ended well", () => {
    const ran = (result: string, status = "done") => ({ type: "tool", id: "p", name: "run_python", arguments: "{}", status, result }) as MessagePart;
    expect(toolFiles([ran("total 5\n\nSaved: growth.csv, report/index.html"), ran("Ran with no output."), ran("Saved: late.txt\n\nTraceback", "error")])).toEqual(["growth.csv", "report/index.html", "late.txt"]);
    // A workbook has a row of its own below the reply.
    const m = reply({ parts: [ran("Saved: growth.csv, growth.xlsx")], producedFiles: [{ path: "growth.xlsx", size: 1, mime: "x" }] });
    expect(madeFiles(m)).toEqual(["growth.csv"]);
    // Its version of a file is newer than the one in the text before it.
    expect(textFiles([said('```html path="report/index.html"\n<p>1</p>\n```'), ran("Saved: report/index.html")])).toEqual([]);
  });

  it("adds what stands in its text, and names a file once", () => {
    const m = reply({
      content: '```css path="styles.css"\nbody{}\n```',
      parts: [call(create("index.html")), said('```css path="styles.css"\nbody{}\n```')],
    });
    expect(madeFiles(m)).toEqual(["index.html", "styles.css"]);
    expect(madeFiles(m)).toBe(madeFiles(m));
  });

  it("is nothing for a question, a failure or plain words", () => {
    expect(madeFiles(reply({ role: "user", content: '```html path="a.html"\nx\n```' }))).toEqual([]);
    expect(madeFiles(reply({ error: true, content: '```html path="a.html"\nx\n```' }))).toEqual([]);
    expect(mayHoldFiles(reply({ content: "Hello." }))).toBe(false);
    expect(mayHoldFiles(undefined)).toBe(false);
  });
});

describe("a reply that is still being written", () => {
  const half = '{"command":"create","path":"index.html","file_text":"<title>Tips</title>\\n<h1>T';

  it("already counts the file it is on", () => {
    expect(workedOn(reply({ parts: [call(half, "writing")] }))).toEqual(["index.html"]);
    // Which part of a file is changed says nothing yet about whether it can be.
    expect(workedOn(reply({ parts: [call({ command: "str_replace", path: "a.js", old_str: "x" }, "writing")] }))).toEqual([]);
  });

  it("shows as much of the file as has arrived", () => {
    expect(growingFiles(reply({ parts: [call(half, "writing")] }), () => undefined)).toMatchObject([
      { path: "index.html", type: "html", title: "Tips", code: "<title>Tips</title>\n<h1>T", complete: false },
    ]);
  });

  it("adds to what is there when it appends", () => {
    const more = call('{"command":"append","path":"index.html","append_text":"two', "writing");
    expect(growingFiles(reply({ parts: [more] }), (p) => (p === "index.html" ? "one " : undefined))[0].code).toBe("one two");
  });

  it("does not take a copy in the text for the file", () => {
    const m = reply({ content: '```html path="index.html"\nonly half of it\n```', parts: [call(create("index.html", "all of it"))] });
    expect(growingFiles(m, () => undefined)).toEqual([]);
  });

  it("reads a file in its text while the fence is open", () => {
    expect(growingFiles(reply({ content: '```html path="a.html"\n<p>half' }), () => undefined)).toMatchObject([{ path: "a.html", complete: false }]);
  });
});

describe("files in the text of a reply", () => {
  const block = (path: string, code: string) => said(`\`\`\`html path="${path}"\n${code}\n\`\`\``);

  it("are there as they were last written", () => {
    expect(textFiles([block("a.html", "one"), block("b.html", "b"), block("a.html", "two")]).map((f) => [f.path, f.code])).toEqual([["b.html", "b"], ["a.html", "two"]]);
  });

  it("are not there any more once a tool changed, moved or removed them", () => {
    const text = [block("a.html", "1"), block("b.html", "2"), block("c.html", "3"), block("d.html", "4")];
    const calls = [
      call({ command: "str_replace", path: "a.html", old_str: "1", new_str: "2" }),
      call({ command: "rename", old_path: "b.html", new_path: "e.html" }),
      call({ command: "delete", path: "c.html" }),
      call({ command: "view", path: "d.html" }),
    ];
    expect(textFiles([...text, ...calls]).map((f) => f.path)).toEqual(["d.html"]);
    expect(textFiles([...text, ...calls, block("a.html", "all of it anew")]).map((f) => f.path)).toEqual(["d.html", "a.html"]);
  });

  it("are not what a reply only showed a part of", () => {
    const content = '```css path="a.css"\n.x{}\n```';
    const m = reply({ content, excerpts: ["a.css#4"] });
    expect(filesInText(m)).toEqual([]);
    expect(madeFiles(m)).toEqual([]);
    expect(madeFiles(reply({ content }))).toEqual(["a.css"]);
  });
});
