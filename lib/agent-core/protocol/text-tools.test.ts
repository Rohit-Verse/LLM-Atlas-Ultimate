import { describe, expect, it } from "vitest";
import {
  createTextToolParser,
  parseLooseJson,
  renderToolPrompt,
  repairToolArguments,
  toTextTranscript,
  type TextMessage,
  type TextToolDef,
} from "./text-tools";

const TOOLS: TextToolDef[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
  },
  { type: "function", function: { name: "web_search" } },
];
const NAMES = TOOLS.map((t) => t.function.name);

let n = 0;
const ids = () => `id${++n}`;
const parser = (leadingJson = false) => createTextToolParser({ toolNames: NAMES, leadingJson, newId: ids });

/** Feed a reply one character at a time — the worst case for tag detection. */
function drip(text: string, leadingJson = false) {
  const p = parser(leadingJson);
  let out = "";
  const calls = [];
  for (const ch of text) {
    const r = p.push(ch);
    out += r.text;
    calls.push(...r.calls);
  }
  const r = p.flush();
  return { text: out + r.text, calls: [...calls, ...r.calls] };
}

describe("renderToolPrompt", () => {
  it("lists every tool with its schema and shows the envelope", () => {
    const prompt = renderToolPrompt(TOOLS);
    expect(prompt).toContain("<tool_call>");
    expect(prompt).toContain('"name":"read_file"');
    expect(prompt).toContain('"required":["path"]');
    // A tool with no schema still gets a valid one.
    expect(prompt).toContain('"name":"web_search","description":"","parameters":{"type":"object"');
  });
});

describe("toTextTranscript", () => {
  const convo: TextMessage[] = [
    { role: "system", content: "You are Atlas." },
    { role: "user", content: "read a and b" },
    {
      role: "assistant",
      content: "Reading both.",
      tool_calls: [
        { id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a"}' } },
        { id: "c2", type: "function", function: { name: "read_file", arguments: '{"path":"b"}' } },
      ],
    },
    { role: "tool", tool_call_id: "c1", content: "AAA" },
    { role: "tool", tool_call_id: "c2", content: "BBB" },
  ];
  const out = toTextTranscript(convo, TOOLS);

  it("appends the manual to the existing system prompt", () => {
    expect(out[0].role).toBe("system");
    expect(out[0].content).toMatch(/^You are Atlas\.\n\n# Tools/);
  });

  it("leaves no native tool fields behind", () => {
    expect(out.some((m) => m.role === "tool" || m.tool_calls || m.tool_call_id)).toBe(false);
  });

  it("writes the assistant's calls as envelopes after its text", () => {
    const a = out[2].content as string;
    expect(a.startsWith("Reading both.\n<tool_call>")).toBe(true);
    expect(a.match(/<tool_call>/g)).toHaveLength(2);
    expect(a).toContain('{"name":"read_file","arguments":{"path":"b"}}');
  });

  it("merges consecutive results into one user turn, named by the call they answer", () => {
    expect(out).toHaveLength(4);
    expect(out[3].role).toBe("user");
    expect(out[3].content).toBe(
      '<tool_response name="read_file">\nAAA\n</tool_response>\n<tool_response name="read_file">\nBBB\n</tool_response>',
    );
  });

  it("adds a system message when the transcript has none", () => {
    const o = toTextTranscript([{ role: "user", content: "hi" }], TOOLS);
    expect(o[0].role).toBe("system");
    expect(o).toHaveLength(2);
  });

  it("survives malformed stored arguments instead of throwing", () => {
    const o = toTextTranscript(
      [
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "x", type: "function", function: { name: "read_file", arguments: '{"path":' } }],
        },
      ],
      TOOLS,
    );
    expect(o[1].content).toContain('"arguments":{"path":null}');
  });

  it("round-trips: its own envelopes parse back to the same calls", () => {
    const r = drip(out[2].content as string);
    expect(r.text.trim()).toBe("Reading both.");
    expect(r.calls.map((c) => [c.name, c.arguments])).toEqual([
      ["read_file", '{"path":"a"}'],
      ["read_file", '{"path":"b"}'],
    ]);
  });
});

describe("parseLooseJson / repairToolArguments", () => {
  it("accepts fenced JSON, trailing commas and surrounding prose", () => {
    expect(parseLooseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseLooseJson('{"a":[1,2,],}')).toEqual({ a: [1, 2] });
    expect(parseLooseJson('Sure! {"a":"}"} done')).toEqual({ a: "}" });
  });

  it("closes a value that was cut off", () => {
    expect(parseLooseJson('{"path":"src/a.ts","opts":{"deep":true')).toEqual({
      path: "src/a.ts",
      opts: { deep: true },
    });
    expect(parseLooseJson('{"q":"hello wor')).toEqual({ q: "hello wor" });
  });

  it("returns undefined for things that are not JSON", () => {
    expect(parseLooseJson("just words")).toBeUndefined();
  });

  it("passes valid arguments through untouched", () => {
    expect(repairToolArguments('{"a":1}')).toEqual({ arguments: '{"a":1}', repaired: false, ok: true });
    expect(repairToolArguments("")).toEqual({ arguments: "{}", repaired: false, ok: true });
  });

  it("repairs, and says so", () => {
    expect(repairToolArguments('{"a":1,}')).toEqual({ arguments: '{"a":1}', repaired: true, ok: true });
    // Double-encoded.
    expect(repairToolArguments('"{\\"a\\":1}"')).toEqual({ arguments: '{"a":1}', repaired: true, ok: true });
  });

  it("reports failure rather than inventing arguments", () => {
    expect(repairToolArguments("nope")).toEqual({ arguments: "{}", repaired: true, ok: false });
    expect(repairToolArguments("[1,2]").ok).toBe(false);
  });
});

describe("createTextToolParser", () => {
  it("passes an ordinary answer through unchanged", () => {
    const r = drip("The answer is 4 < 5, and a <b>tag</b> is fine.");
    expect(r.text).toBe("The answer is 4 < 5, and a <b>tag</b> is fine.");
    expect(r.calls).toEqual([]);
  });

  it("streams text immediately, holding back only a possible tag prefix", () => {
    const p = parser();
    expect(p.push("Hello wor").text).toBe("Hello wor");
    expect(p.push("ld <tool").text).toBe("ld ");
    expect(p.push("box> ok").text).toBe("<toolbox> ok");
  });

  it("extracts a call and the text before it", () => {
    const r = drip('Let me look.\n<tool_call>\n{"name": "read_file", "arguments": {"path": "a.ts"}}\n</tool_call>');
    expect(r.text).toBe("Let me look.\n");
    expect(r.calls).toEqual([{ id: expect.any(String), name: "read_file", arguments: '{"path":"a.ts"}' }]);
  });

  it("extracts several calls and drops the whitespace between them", () => {
    const r = drip(
      '<tool_call>{"name":"read_file","arguments":{"path":"a"}}</tool_call>\n\n<tool_call>{"name":"web_search","arguments":{"q":"x"}}</tool_call>\n',
    );
    expect(r.text).toBe("");
    expect(r.calls.map((c) => c.name)).toEqual(["read_file", "web_search"]);
    expect(new Set(r.calls.map((c) => c.id)).size).toBe(2);
  });

  it("settles a block the model never closed", () => {
    const r = drip('<tool_call>\n{"name":"read_file","arguments":{"path":"a"}}');
    expect(r.calls).toHaveLength(1);
    expect(r.text).toBe("");
  });

  it("treats a second opening tag as the end of an unclosed block", () => {
    const r = drip(
      '<tool_call>{"name":"read_file","arguments":{"path":"a"}}<tool_call>{"name":"read_file","arguments":{"path":"b"}}</tool_call>',
    );
    expect(r.calls.map((c) => c.arguments)).toEqual(['{"path":"a"}', '{"path":"b"}']);
  });

  it("repairs sloppy JSON inside the block", () => {
    const r = drip('<tool_call>{"name":"read_file","arguments":{"path":"a",},}</tool_call>');
    expect(r.calls[0].arguments).toBe('{"path":"a"}');
  });

  it("accepts arguments given as a JSON string, and the `parameters` spelling", () => {
    const a = drip('<tool_call>{"name":"read_file","arguments":"{\\"path\\":\\"a\\"}"}</tool_call>');
    expect(a.calls[0].arguments).toBe('{"path":"a"}');
    const b = drip('<tool_call>{"name":"read_file","parameters":{"path":"a"}}</tool_call>');
    expect(b.calls[0].arguments).toBe('{"path":"a"}');
  });

  it("accepts the <function=name> envelope", () => {
    const r = drip('Checking. <function=read_file>{"path":"a"}</function>');
    expect(r.text).toBe("Checking. ");
    expect(r.calls).toEqual([{ id: expect.any(String), name: "read_file", arguments: '{"path":"a"}' }]);
  });

  it("leaves a block naming an unoffered tool as visible text", () => {
    const src = '<tool_call>{"name":"rm_rf","arguments":{}}</tool_call>';
    const r = drip(src);
    expect(r.calls).toEqual([]);
    expect(r.text).toBe(src);
  });

  it("leaves a block that is not JSON as visible text", () => {
    const src = "Use <tool_call>like this</tool_call> to call.";
    expect(drip(src)).toEqual({ text: src, calls: [] });
  });

  describe("leadingJson", () => {
    it("accepts a reply that is only a call object", () => {
      const r = drip('{"name":"read_file","arguments":{"path":"a"}}', true);
      expect(r.text).toBe("");
      expect(r.calls).toHaveLength(1);
    });

    it("accepts a fenced call and an array of calls", () => {
      const fenced = drip('```json\n{"name":"web_search","arguments":{"q":"x"}}\n```', true);
      expect(fenced.calls.map((c) => c.name)).toEqual(["web_search"]);
      const many = drip('[{"name":"read_file","arguments":{"path":"a"}},{"name":"read_file","arguments":{"path":"b"}}]', true);
      expect(many.calls).toHaveLength(2);
    });

    it("gives back JSON that is an answer, not a call", () => {
      const src = '{"total": 3, "items": ["a"]}';
      expect(drip(src, true)).toEqual({ text: src, calls: [] });
    });

    it("does not delay an ordinary answer", () => {
      const p = parser(true);
      expect(p.push("Sure").text).toBe("Sure");
    });

    it("is off by default, so bare JSON is never swallowed in native mode", () => {
      const src = '{"name":"read_file","arguments":{"path":"a"}}';
      expect(drip(src)).toEqual({ text: src, calls: [] });
    });
  });
});

// Observed live from a Nemotron route on 2026-11-13, verbatim in shape.
describe("the <function=…><parameter=…> dialect", () => {
  const p = () => createTextToolParser({ toolNames: ["atlas_catalog", "read_file"], newId: ids });
  const all = (text: string) => {
    const x = p();
    const a = x.push(text);
    const b = x.flush();
    return { text: a.text + b.text, calls: [...a.calls, ...b.calls] };
  };

  it("reads a function with parameter tags inside a tool_call block", () => {
    const r = all(
      "Let me check. <tool_call> <function=atlas_catalog> <parameter=command> search </parameter> <parameter=search_query> cohere </parameter> <parameter=max_results> 20 </parameter> </function> </tool_call>",
    );
    expect(r.text).toBe("Let me check. ");
    expect(r.calls.map((c) => [c.name, JSON.parse(c.arguments)])).toEqual([
      ["atlas_catalog", { command: "search", search_query: "cohere", max_results: 20 }],
    ]);
  });

  it("reads several such blocks in a row", () => {
    const one = (q: string) =>
      `<tool_call> <function=atlas_catalog> <parameter=search_query> ${q} </parameter> </function> </tool_call>`;
    const r = all(`${one("ai21")} ${one("xai")}`);
    expect(r.text).toBe("");
    expect(r.calls.map((c) => JSON.parse(c.arguments).search_query)).toEqual(["ai21", "xai"]);
  });

  it("reads the bare form with no tool_call wrapper", () => {
    const r = all("<function=read_file><parameter=path>src/a.ts</parameter></function>");
    expect(r.calls.map((c) => c.arguments)).toEqual(['{"path":"src/a.ts"}']);
  });

  it("keeps structured values structured and leaves prose values as strings", () => {
    const r = all(
      '<function=read_file><parameter=path>a b.ts</parameter><parameter=opts>{"deep":true}</parameter><parameter=flag>true</parameter></function>',
    );
    expect(JSON.parse(r.calls[0].arguments)).toEqual({ path: "a b.ts", opts: { deep: true }, flag: true });
  });

  it("accepts a function with no arguments", () => {
    expect(all("<function=read_file></function>").calls[0].arguments).toBe("{}");
  });

  it("still refuses a function nobody offered", () => {
    const src = "<function=rm_rf><parameter=path>/</parameter></function>";
    expect(all(src)).toEqual({ text: src, calls: [] });
  });
});
