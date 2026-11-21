import { describe, expect, it } from "vitest";
import { describeToolCall, parseSearchResult, summarizeSteps } from "./tool-display";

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
    expect(describeToolCall({ name: "run_python", status: "error" }).label).toBe("Ran Python (failed)");
    expect(
      summarizeSteps([
        { type: "tool", name: "run_python", status: "error", display: "declined by user" },
        { type: "tool", name: "web_search", status: "done" },
      ]),
    ).toBe("Searched the web");
    // A call the gate refused never ran, so it did not fail.
    expect(describeToolCall({ name: "run_python", status: "error", display: "declined by user" }).label).toBe(
      "Run Python: declined by user",
    );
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
    expect(v.target).toBe("/workspace/index.html");
    expect(v.detail).toMatchObject({ kind: "code", lang: "html", code: "<h1>Hi</h1>" });
    expect(describeToolCall({ name: "memory", arguments: '{"command":"view"}', status: "done" }).label).toBe(
      "Read memory",
    );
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

describe("parseSearchResult", () => {
  it("ignores blocks without a URL", () => {
    expect(parseSearchResult("No results found. Try a different phrasing.")).toEqual([]);
  });
});

describe("summarizeSteps", () => {
  it("counts actions in the order they first ran, after the thinking time", () => {
    expect(
      summarizeSteps([
        { type: "thinking", ms: 4_200 },
        { type: "tool", name: "web_search" },
        { type: "text" },
        { type: "tool", name: "web_search" },
        { type: "tool", name: "run_python" },
        { type: "thinking", ms: 7_900 },
      ]),
    ).toBe("Thought for 12s · searched the web twice · ran Python");
  });

  it("works with no thinking", () => {
    expect(summarizeSteps([{ type: "tool", name: "run_python" }])).toBe("Ran Python");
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
