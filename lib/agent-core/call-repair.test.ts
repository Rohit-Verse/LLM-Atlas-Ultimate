import { describe, expect, it } from "vitest";
import { repairCall, repairNote, resolveToolName, unknownToolMessage } from "./call-repair";
import { repairEscapes } from "./protocol/loose-json";

const def = (name: string, properties: Record<string, unknown>, required: string[] = []) => ({
  function: { name, parameters: { type: "object", properties, required } },
});

const DEFS = [
  def("read_file", { path: { type: "string" }, offset: { type: "number" }, limit: { type: "number" } }, ["path"]),
  def("write_file", { path: { type: "string" }, content: { type: "string" } }, ["path", "content"]),
  def(
    "edit_file",
    { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean" } },
    ["path", "old_string", "new_string"],
  ),
  def(
    "multi_edit",
    {
      path: { type: "string" },
      edits: {
        type: "array",
        items: { type: "object", properties: { old_string: { type: "string" }, new_string: { type: "string" } }, required: ["old_string", "new_string"] },
      },
    },
    ["path", "edits"],
  ),
  def("bash", { command: { type: "string" }, timeout_ms: { type: "number" }, run_in_background: { type: "boolean" } }, ["command"]),
  def("grep", { pattern: { type: "string" }, path: { type: "string" }, output_mode: { type: "string", enum: ["files_with_matches", "content"] } }, ["pattern"]),
  def(
    "todo_write",
    { todos: { type: "array", items: { type: "object", properties: { content: { type: "string" }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } } } } },
    ["todos"],
  ),
];
const args = (r: { arguments: string }) => JSON.parse(r.arguments);

describe("tool names", () => {
  const offered = DEFS.map((d) => d.function.name);

  it("maps another product's name for the same tool", () => {
    expect(resolveToolName("Read", offered)).toBe("read_file");
    expect(resolveToolName("functions.write_file", offered)).toBe("write_file");
    expect(resolveToolName("str_replace_editor", offered)).toBe("edit_file");
    expect(resolveToolName("MultiEdit", offered)).toBe("multi_edit");
    expect(resolveToolName("run_terminal_cmd", offered)).toBe("bash");
    expect(resolveToolName("TodoWrite", offered)).toBe("todo_write");
  });

  it("does not guess when a name could mean two offered tools", () => {
    expect(resolveToolName("search", ["grep", "web_search"])).toBeNull();
    expect(resolveToolName("search", ["grep"])).toBe("grep");
  });

  it("answers an unknown name with the nearest ones and the full list", () => {
    const m = unknownToolMessage("gerp", offered);
    expect(m).toContain("Did you mean grep?");
    expect(m).toContain("read_file");
    const r = repairCall("deploy_to_mars", '{"a":1}', DEFS);
    expect(r.error).toContain('no tool called "deploy_to_mars"');
    expect(args(r)).toEqual({ a: 1 });
  });
});

describe("arguments", () => {
  it("leaves a correct call byte for byte as it was", () => {
    const raw = '{"path": "a.ts",  "content": "x"}';
    expect(repairCall("write_file", raw, DEFS)).toEqual({ name: "write_file", arguments: raw, notes: [] });
  });

  it("renames parameters and says so", () => {
    const r = repairCall("Edit", '{"file_path":"a.ts","old_str":"a","new_str":"b"}', DEFS);
    expect(r.name).toBe("edit_file");
    expect(args(r)).toEqual({ path: "a.ts", old_string: "a", new_string: "b" });
    expect(repairNote(r.notes)).toContain('called "path", not "file_path"');
  });

  it("knows both names of a changed text, whichever the tool has", () => {
    const defs = [
      def("workspace", {
        command: { type: "string", enum: ["str_replace", "rename"] },
        path: { type: "string" },
        old_str: { type: "string" },
        new_str: { type: "string" },
        old_path: { type: "string" },
        new_path: { type: "string" },
        edits: { type: "array", items: { type: "object", properties: { old_str: { type: "string" }, new_str: { type: "string" } } } },
      }),
    ];
    expect(args(repairCall("workspace", '{"command":"str_replace","file":"a.ts","old_string":"a","new_string":"b"}', defs))).toEqual({ command: "str_replace", path: "a.ts", old_str: "a", new_str: "b" });
    expect(args(repairCall("workspace", '{"command":"str_replace","path":"a","edits":[{"old_string":"a","new_string":"b"}]}', defs)).edits).toEqual([{ old_str: "a", new_str: "b" }]);
    expect(args(repairCall("workspace", '{"command":"rename","from":"a","to":"b"}', defs))).toEqual({ command: "rename", old_path: "a", new_path: "b" });
    // The names of an editor's tools, where a chat has one tool for its files.
    const made = repairCall("write_file", '{"file_path":"a.html","content":"<p>"}', defs);
    expect(made.name).toBe("workspace");
    expect(made.error).toBeUndefined();
    expect(args(made)).toEqual({ command: "create", path: "a.html", file_text: "<p>" });
    expect(made.notes[0]).toContain("in your reply");
    expect(args(repairCall("edit_file", '{"path":"a","old_string":"a","new_string":"b"}', defs))).toMatchObject({ command: "str_replace", old_str: "a", new_str: "b" });
    expect(args(repairCall("Read", '{"file_path":"a"}', defs))).toEqual({ command: "view", path: "a" });
  });

  it("converts types where only one reading exists", () => {
    expect(args(repairCall("read_file", '{"path":"a","offset":"10","limit":null}', DEFS))).toEqual({ path: "a", offset: 10 });
    expect(args(repairCall("bash", '{"command":"x","run_in_background":"true","timeout":60}', DEFS))).toEqual({
      command: "x",
      run_in_background: true,
      timeout_ms: 60_000,
    });
    expect(args(repairCall("grep", '{"pattern":"x","output_mode":"Content"}', DEFS)).output_mode).toBe("content");
  });

  it("parses an array sent as text, and fixes names inside it", () => {
    const r = repairCall(
      "multi_edit",
      JSON.stringify({ path: "a", edits: JSON.stringify([{ old_text: "1", new_text: "2" }]) }),
      DEFS,
    );
    expect(args(r).edits).toEqual([{ old_string: "1", new_string: "2" }]);
    expect(args(repairCall("todo_write", '{"todos":[{"content":"a","status":"in-progress"}]}', DEFS)).todos[0].status).toBe("in_progress");
  });

  it("writes an object given as a file's content as JSON text", () => {
    const r = repairCall("write_file", '{"path":"package.json","content":{"name":"x"}}', DEFS);
    expect(args(r).content).toBe('{\n  "name": "x"\n}');
  });

  it("repairs raw newlines and unknown escapes inside strings without losing anything", () => {
    const raw = '{"path":"a.js","content":"const re = /\\d+/;\nlet s = \'it\\\'s\';\n"}';
    const r = repairCall("write_file", raw, DEFS);
    expect(r.error).toBeUndefined();
    expect(args(r).content).toBe("const re = /\\d+/;\nlet s = 'it's';\n");
    expect(repairEscapes('{"a":"\\u12"}')).toBe('{"a":"\\\\u12"}');
  });

  it("removes trailing commas but not commas inside strings", () => {
    const r = repairCall("write_file", '{"path":"a","content":"[1,2,]",}', DEFS);
    expect(args(r)).toEqual({ path: "a", content: "[1,2,]" });
  });

  it("never completes a cut-off call that writes", () => {
    const cut = '{"path":"index.html","content":"<html><body>half a pa';
    const r = repairCall("write_file", cut, DEFS);
    expect(r.error).toMatch(/not valid JSON/);
    expect(r.arguments).toBe("{}");
  });

  it("may complete a cut-off call that only reads", () => {
    const r = repairCall("read_file", '{"path":"src/app.ts"', DEFS, { readOnly: true });
    expect(r.error).toBeUndefined();
    expect(args(r)).toEqual({ path: "src/app.ts" });
  });

  it("names the parameter that is missing and shows the shape", () => {
    const r = repairCall("write_file", '{"path":"a"}', DEFS);
    expect(r.error).toContain('it needs "content"');
    expect(r.error).toContain("path (string), content (string)");
  });

  it("treats no arguments as an empty object, which every provider accepts", () => {
    const r = repairCall("list", "", [def("list_files", { path: { type: "string" } })]);
    expect(r).toMatchObject({ name: "list_files", arguments: "{}" });
    expect(r.error).toBeUndefined();
  });
});
