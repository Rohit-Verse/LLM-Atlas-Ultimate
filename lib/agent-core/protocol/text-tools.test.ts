import { describe, expect, it } from "vitest";
import { parseIntactJson, parseLooseJson, repairToolArguments } from "./loose-json";
import {
  createTextToolParser,
  renderToolPrompt,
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

let n = 0;
const ids = () => `id${++n}`;
const parser = (tools = TOOLS) => createTextToolParser({ tools, newId: ids });

/** Feed a reply one character at a time — the worst case for tag detection. */
function drip(text: string, tools = TOOLS) {
  const p = parser(tools);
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

  describe("a reply that is nothing but JSON", () => {
    it("accepts a reply that is only a call object", () => {
      const r = drip('{"name":"read_file","arguments":{"path":"a"}}');
      expect(r.text).toBe("");
      expect(r.calls).toHaveLength(1);
    });

    it("accepts a fenced call and an array of calls", () => {
      const fenced = drip('```json\n{"name":"web_search","arguments":{"q":"x"}}\n```');
      expect(fenced.calls.map((c) => c.name)).toEqual(["web_search"]);
      const many = drip('[{"name":"read_file","arguments":{"path":"a"}},{"name":"read_file","arguments":{"path":"b"}}]');
      expect(many.calls).toHaveLength(2);
    });

    it("gives back JSON that is an answer, not a call", () => {
      const src = '{"total": 3, "items": ["a"]}';
      expect(drip(src)).toEqual({ text: src, calls: [] });
    });

    it("does not delay an ordinary answer", () => {
      const p = parser();
      expect(p.push("Sure").text).toBe("Sure");
    });

    it("streams JSON that cannot be a call as soon as its first key shows it", () => {
      const p = parser();
      expect(p.push('{"na').text).toBe("");
      expect(p.push('me": "Ada", "role": ').text).toBe('{"name": "Ada", "role": ');
      expect(parser().push('{"total": 3').text).toBe('{"total": 3');
    });
  });
});

// Observed live from a Nemotron route on 2026-11-13, verbatim in shape.
describe("the <function=…><parameter=…> dialect", () => {
  const p = () => createTextToolParser({ tools: [{ type: "function", function: { name: "atlas_catalog" } }, TOOLS[0]], newId: ids });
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

describe("text arguments", () => {
  const WRITE: TextToolDef = {
    type: "function",
    function: {
      name: "write_file",
      parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, n: { type: "number" } } },
    },
  };
  const read = (s: string, extra: Partial<Parameters<typeof createTextToolParser>[0]> = {}) => {
    const p = createTextToolParser({ tools: [WRITE], newId: ids, ...extra });
    const a = p.push(s);
    const b = p.flush();
    return { text: a.text + b.text, calls: [...a.calls, ...b.calls], opening: a.opening };
  };
  const args = (r: { calls: { arguments: string }[] }) => JSON.parse(r.calls[0].arguments);

  it("keeps a file's own indentation, and does not read JSON files as objects", () => {
    const r = read(
      '<tool_call>\n<function=write_file>\n<parameter=path>\npackage.json\n</parameter>\n<parameter=content>\n  {"a": 1,\n   "b": 2}\n</parameter>\n<parameter=n>\n5\n</parameter>\n</function>\n</tool_call>',
    );
    expect(args(r)).toEqual({ path: "package.json", content: '  {"a": 1,\n   "b": 2}', n: 5 });
  });

  it("repairs raw newlines in JSON instead of showing the markup", () => {
    const r = read('<tool_call>{"name":"write_file","arguments":{"path":"a","content":"x\ny"}}</tool_call>');
    expect(args(r).content).toBe("x\ny");
  });

  it("passes on what it cannot read, so the model is told rather than the turn ending", () => {
    const r = read('<tool_call>{"name":"write_file","arguments":{"path":"a","content":"<a class="b">"}}</tool_call>');
    expect(r.text).toBe("");
    expect(r.calls[0].name).toBe("write_file");
    expect(() => JSON.parse(r.calls[0].arguments)).toThrow();
  });

  it("never completes a file the reply was cut off inside", () => {
    for (const cut of [
      '<tool_call>{"name":"write_file","arguments":{"path":"a","content":"half',
      "<tool_call><function=write_file><parameter=path>a</parameter><parameter=content>half",
      '<minimax:tool_call><invoke name="write_file"><parameter name="path">a</parameter><parameter name="content">half',
    ]) {
      const r = read(cut);
      expect(r.calls).toHaveLength(1);
      expect(() => JSON.parse(r.calls[0].arguments)).toThrow();
    }
  });

  it("adds a closing bracket the model forgot, once its text was complete", () => {
    const r = read('<tool_call>{"name":"write_file","arguments":{"path":"a","content":"x"}</tool_call>');
    expect(args(r)).toEqual({ path: "a", content: "x" });
  });

  it("names the tool as soon as its block opens", () => {
    const p = createTextToolParser({ tools: [WRITE], newId: ids });
    expect(p.push('<tool_call>{"name": "write_').opening).toBeUndefined();
    expect(p.push('file", "arguments": {"path"').opening).toBe("write_file");
    expect(p.push(': "a"').opening).toBeUndefined();
  });

  it("lets a caller resolve names, or take any name in the protocol it asked for", () => {
    const src = '<tool_call>{"name":"Write","arguments":{"path":"a"}}</tool_call>';
    expect(read(src).text).toBe(src);
    expect(read(src, { resolveName: (n) => (n === "Write" ? "write_file" : null) }).calls[0].name).toBe("Write");
    expect(read(src, { anyName: true }).calls[0].name).toBe("Write");
  });
});

// What each family writes when its host has no parser for it.
describe("native formats that reach us as text", () => {
  const cases: [string, string][] = [
    ["GLM", "<tool_call>read_file\n<arg_key>path</arg_key>\n<arg_value>a.ts</arg_value>\n</tool_call>"],
    ["MiniMax", '<minimax:tool_call>\n<invoke name="read_file">\n<parameter name="path">a.ts</parameter>\n</invoke>\n</minimax:tool_call>'],
    ["Claude", '<function_calls>\n<invoke name="read_file">\n<parameter name="path">a.ts</parameter>\n</invoke>\n</function_calls>'],
    ["a bare invoke", '<invoke name="read_file"><parameter name="path">a.ts</parameter></invoke>'],
    [
      "DeepSeek V3.2",
      '<｜DSML｜function_calls>\n<｜DSML｜invoke name="read_file">\n<｜DSML｜parameter name="path" string="true">a.ts</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜function_calls>',
    ],
    [
      "DeepSeek V3",
      "<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>read_file\n```json\n{\"path\":\"a.ts\"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>",
    ],
    [
      "DeepSeek V3.1",
      '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>read_file<｜tool▁sep｜>{"path":"a.ts"}<｜tool▁call▁end｜><｜tool▁calls▁end｜>',
    ],
    [
      "Kimi",
      '<|tool_calls_section_begin|><|tool_call_begin|>functions.read_file:0<|tool_call_argument_begin|>{"path":"a.ts"}<|tool_call_end|><|tool_calls_section_end|>',
    ],
    ["Mistral", '[TOOL_CALLS][{"name": "read_file", "arguments": {"path": "a.ts"}}]'],
    ["newer Mistral", '[TOOL_CALLS]read_file[ARGS]{"path": "a.ts"}'],
    ["Llama", '<|python_tag|>{"name": "read_file", "parameters": {"path": "a.ts"}}<|eom_id|>'],
  ];
  it.each(cases)("%s", (_family, src) => {
    const r = drip(`On it. ${src}`);
    expect(r.text.trim()).toBe("On it.");
    expect(r.calls.map((c) => [c.name, JSON.parse(c.arguments)])).toEqual([["read_file", { path: "a.ts" }]]);
  });

  it("reads several calls from one block", () => {
    const one = (p: string) => `<invoke name="read_file"><parameter name="path">${p}</parameter></invoke>`;
    const r = drip(`<function_calls>${one("a")}${one("b")}</function_calls>`);
    expect(r.calls.map((c) => c.arguments)).toEqual(['{"path":"a"}', '{"path":"b"}']);
  });

  it("leaves an explanation of the format alone", () => {
    const src = 'Write <function_calls><invoke name="your_tool"></invoke></function_calls> to call a tool.';
    expect(drip(src)).toEqual({ text: src, calls: [] });
  });
});

describe("parseIntactJson", () => {
  it("adds brackets only after complete text, and nothing at all to an unfinished value", () => {
    expect(parseIntactJson('{"a":{"b":"c"}')).toEqual({ a: { b: "c" } });
    expect(parseIntactJson('{"a":"b')).toBeUndefined();
    expect(parseIntactJson('{"a":{"b":"c"}', false)).toBeUndefined();
  });
});
