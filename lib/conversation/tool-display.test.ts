import { describe, expect, it } from "vitest";
import { describeToolCall, linesWritten, parseSearchResult, readArgs, summarizeCalls } from "./tool-display";

describe("describeToolCall", () => {
  it("names a web search by its query and shows what it found", () => {
    const v = describeToolCall({
      name: "web_search",
      arguments: '{"search_query":"tcp congestion control"}',
      result: "[1] TCP - Wikipedia\nhttps://en.wikipedia.org/wiki/TCP\nThe protocol…\n\n[2] RFC 5681\nhttps://www.rfc-editor.org/rfc/rfc5681\nCongestion control",
      status: "done",
    });
    expect(v.label).toBe("Searched the web");
    expect(v.target).toBe("tcp congestion control");
    expect(v.detail.kind).toBe("sources");
    if (v.detail.kind === "sources") expect(v.detail.sources.map((s) => s.url)).toHaveLength(2);
  });

  it("uses the present tense while running and says when it failed", () => {
    expect(describeToolCall({ name: "web_search", status: "running" }).label).toBe("Searching the web");
    expect(describeToolCall({ name: "web_search", status: "error" }).label).toBe("Could not search the web");
    expect(describeToolCall({ name: "write_file", arguments: '{"path":"a.js"}', status: "error" }).label).toBe("Could not write");
    expect(describeToolCall({ name: "delete_file", arguments: '{"path":"a.js"}', status: "error" }).label).toBe("Could not delete");
    // These did run, whatever came of it.
    expect(describeToolCall({ name: "run_python", status: "error" }).label).toBe("Ran Python with an error");
    expect(describeToolCall({ name: "bash", arguments: '{"command":"npm test"}', status: "error" }).label).toBe("Ran, with errors:");
    expect(
      summarizeCalls([
        { name: "run_python", status: "error", display: "declined by user" },
        { name: "web_search", status: "done" },
      ]),
    ).toBe("Searched the web");
    // A call the gate refused never ran, so it did not fail.
    expect(describeToolCall({ name: "run_python", status: "error", display: "declined by user" }).label).toBe(
      "Run Python: declined by user",
    );
  });

  it("does not count a write that was refused as written", () => {
    const write = (status: string) => ({ name: "write_file", arguments: '{"path":"index.html"}', status });
    expect(summarizeCalls([{ name: "read_file", arguments: '{"path":"a.css"}', status: "done" }, write("error")])).toBe("Read a.css");
    expect(summarizeCalls([write("error"), write("done")])).toBe("Wrote index.html");
    expect(summarizeCalls([{ name: "bash", arguments: '{"command":"npm test"}', status: "error" }])).toBe("Ran npm test");
  });

  it("shows code and output for Python, targeting its first real line", () => {
    const v = describeToolCall({
      name: "run_python",
      arguments: JSON.stringify({ code: "# sum\nprint(sum(range(10)))" }),
      result: "45",
      status: "done",
    });
    expect(v.target).toBe("print(sum(range(10)))");
    expect(v.detail).toEqual({ kind: "code", lang: "python", code: "# sum\nprint(sum(range(10)))", output: "45" });
  });

  it("describes file commands by verb and path", () => {
    const v = describeToolCall({
      name: "workspace",
      arguments: JSON.stringify({ command: "create", path: "/workspace/index.html", file_text: "<h1>Hi</h1>" }),
      status: "done",
    });
    expect(v.label).toBe("Wrote");
    expect(v.target).toBe("index.html");
    expect(v.detail).toMatchObject({ kind: "code", lang: "html", code: "<h1>Hi</h1>" });
  });

  it("says what happened to its memory, and not which note it is kept in", () => {
    const step = (command: string, status: "done" | "error" | "running" = "done") => describeToolCall({ name: "memory", arguments: JSON.stringify({ command, path: "/memories/units.md", file_text: "Prefers metric" }), status });
    expect(step("view").label).toBe("Checked what it remembers");
    expect(step("create").label).toBe("Saved to memory");
    expect(step("create").target).toBeUndefined();
    expect(step("create").detail).toMatchObject({ code: "Prefers metric" });
    expect(step("str_replace", "running").label).toBe("Saving to memory");
    expect(step("insert", "error").label).toBe("Could not save to memory");
    expect(step("delete", "error").label).toBe("Could not forget something");
  });

  it("shows an edit of a chat's file as what went and what came", () => {
    const edits = [
      { old_str: "a", new_str: "b" },
      { old_str: "c", new_str: "" },
    ];
    const v = describeToolCall({ name: "workspace", arguments: JSON.stringify({ command: "str_replace", path: "index.html", edits }), result: "Edited index.html in 2 places.", status: "done" });
    expect(v).toMatchObject({ label: "Edited", target: "index.html" });
    expect(v.detail).toEqual({ kind: "edits", edits: [{ before: "a", after: "b" }, { before: "c", after: "" }], output: undefined });
    // Why it was not made is worth reading.
    expect(describeToolCall({ name: "workspace", arguments: JSON.stringify({ command: "str_replace", path: "index.html", old_str: "a" }), result: "old_str was not found", status: "error" }).detail).toMatchObject({ kind: "edits", output: "old_str was not found" });
  });

  it("labels connector and Atlas tools readably, and falls back to raw JSON", () => {
    expect(describeToolCall({ name: "mcp__linear__create_issue", status: "done" })).toMatchObject({
      label: "Used linear",
      target: "create issue",
    });
    expect(
      describeToolCall({ name: "atlas_catalog", arguments: '{"query":"free long context"}', status: "done" }),
    ).toMatchObject({ label: "Checked Atlas catalog", target: "free long context" });
    const odd = describeToolCall({ name: "mystery", arguments: "{not json", status: "done" });
    expect(odd.label).toBe("Ran mystery");
    expect(odd.detail).toEqual({ kind: "json", input: "{not json", output: undefined });
  });
});

describe("a search that found less than the web", () => {
  it("says where its results come from", () => {
    const v = describeToolCall({
      name: "web_search",
      arguments: '{"search_query":"everest"}',
      status: "done",
      result: "Note: The general web search is not answering right now. These come from Wikipedia only. Say in your answer what could not be checked for that reason.\n\n[1] Mount Everest\nhttps://en.wikipedia.org/wiki/Mount_Everest\n8,848.86 m",
    });
    expect(v.detail).toEqual({
      kind: "sources",
      note: "The general web search is not answering right now. These come from Wikipedia only.",
      sources: [{ title: "Mount Everest", url: "https://en.wikipedia.org/wiki/Mount_Everest", snippet: "8,848.86 m" }],
    });
  });
});

describe("parseSearchResult", () => {
  it("ignores blocks without a URL", () => {
    expect(parseSearchResult("No results found. Try a different phrasing.")).toEqual([]);
  });
});

describe("a script that broke off", () => {
  const python = (status: string) => ({ name: "run_python", arguments: '{"code":"open(1)"}', status });
  it("is not said to have run", () => {
    expect(summarizeCalls([python("error")])).toBe("Ran Python with an error");
    expect(summarizeCalls([python("error"), python("error")])).toBe("Ran Python with errors");
  });
  it("is forgotten once one has worked", () => {
    expect(summarizeCalls([python("error"), python("done")])).toBe("Ran Python");
  });
});

describe("summarizeCalls", () => {
  const call = (name: string, args: object = {}, status = "done") => ({ name, arguments: JSON.stringify(args), status });

  it("names one file, counts several, and counts a file edited twice once", () => {
    expect(
      summarizeCalls([
        call("read_file", { path: "src/a.ts" }),
        call("read_file", { path: "src/b.ts" }),
        call("read_file", { path: "src/a.ts" }),
        call("edit_file", { path: "src/a.ts" }),
        call("multi_edit", { path: "src/a.ts" }),
        call("bash", { command: "npm test" }),
      ]),
    ).toBe("Read 2 files, edited a.ts, ran npm test");
  });

  it("says a long command in words, and counts commands", () => {
    const long = "node -e \"const fs = require('fs'); console.log(fs.readdirSync('.'))\"";
    expect(summarizeCalls([call("bash", { command: long })])).toBe("Ran a command");
    expect(describeToolCall({ name: "bash", arguments: JSON.stringify({ command: long, description: "List the folder" }), status: "done" })).toMatchObject({
      label: "List the folder",
      target: undefined,
      detail: { kind: "code", code: long },
    });
    expect(summarizeCalls([call("bash", { command: "ls" }), call("git", { args: ["status"] })])).toBe("Ran 2 commands");
  });

  it("says a repeated action once, in the order actions first ran", () => {
    expect(summarizeCalls([call("web_search"), call("web_search"), call("run_python")])).toBe("Searched the web, ran Python");
    expect(summarizeCalls([call("grep"), call("glob"), call("web_fetch"), call("web_fetch")])).toBe(
      "Searched the code, read 2 pages",
    );
  });
});

describe("a call still being written", () => {
  const partial = '{"path":"public/app.js","content":"const a = 1;\\nconst b = \\"x\\";\\nconst c';

  it("reads the fields that are finished, and long ones as far as they go", () => {
    expect(readArgs(partial)).toEqual({ path: "public/app.js", content: 'const a = 1;\nconst b = "x";\nconst c' });
    expect(readArgs('{"path":"public/ap')).toEqual({});
    expect(readArgs('{"content":"half an escape \\u00')).toEqual({ content: "half an escape " });
  });

  it("says which file and how much of it there is", () => {
    const v = describeToolCall({ name: "write_file", arguments: partial, status: "writing" });
    expect([v.label, v.target]).toEqual(["Writing", "public/app.js"]);
    expect(linesWritten(partial)).toBe(3);
  });
});

describe("describeToolCall — Atlas tools", () => {
  it("targets the query, not the action", () => {
    expect(
      describeToolCall({
        name: "atlas_catalog",
        arguments: '{"action":"search","query":"large context"}',
        status: "done",
      }).target,
    ).toBe("large context");
  });
});
