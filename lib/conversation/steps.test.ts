import { describe, expect, it } from "vitest";
import { blocksOf, currentThought, duration, groupLabel, liveLabel, type Step, type ToolStep } from "./steps";

const tool = (over: Partial<ToolStep> & { name: string }): ToolStep => ({
  kind: "tool",
  id: over.name,
  args: "{}",
  status: "done",
  ...over,
});

describe("blocksOf", () => {
  it("groups the work between two pieces of text", () => {
    const blocks = blocksOf(
      [
        { type: "thinking", text: "hm", ms: 900 },
        { type: "tool", id: "t1", name: "web_search", arguments: "{}", status: "done", result: "x" },
        { type: "text", text: "Found it." },
        { type: "tool", id: "t2", name: "run_python", arguments: "{}", status: "running" },
        { type: "text", text: "  " },
        { type: "tool", id: "t3", name: "run_python", arguments: "{}", status: "running" },
      ],
      { t2: "line 1" },
    );
    expect(blocks.map((b) => (b.kind === "text" ? b.text : b.steps.map((s) => s.kind)))).toEqual([
      ["thinking", "tool"],
      "Found it.",
      ["tool", "tool"],
    ]);
    const live = blocks[2];
    expect(live.kind === "steps" && live.steps[0].kind === "tool" && live.steps[0].output).toBe("line 1");
  });
});

describe("labels", () => {
  it("summarises a finished group by what it did, or how long it thought", () => {
    const thinking: Step = { kind: "thinking", id: "a", text: "x", ms: 12_400 };
    expect(groupLabel([thinking])).toBe("Thought for 12s");
    expect(groupLabel([{ ...thinking, ms: undefined }])).toBe("Thought");
    expect(groupLabel([thinking, tool({ name: "read_file", args: '{"path":"src/a.ts"}' })])).toBe("Read a.ts");
    expect(groupLabel([tool({ name: "bash", status: "error", display: "declined by user" })])).toContain("declined by user");
    expect(groupLabel([{ kind: "note", id: "n", tone: "good", text: "Checks passed" }])).toBe("Checks passed");
  });

  it("says what is happening now", () => {
    const writing = tool({ name: "write_file", status: "writing", args: '{"path":"a.js","content":"1\\n2\\n3' });
    expect(liveLabel([writing])).toBe("Writing a.js, 3 lines");
    expect(liveLabel([tool({ name: "bash", status: "running", args: '{"command":"npm test"}' })])).toBe("Running npm test");
    // Between two calls the model is thinking, not still doing the last one.
    expect(liveLabel([tool({ name: "read_file" })])).toBe("Thinking");
    expect(liveLabel([])).toBe("Working");
  });

  it("names what could not be done when nothing else was", () => {
    expect(groupLabel([tool({ name: "write_file", args: '{"path":"index.html"}', status: "error" })])).toBe("Could not write index.html");
  });

  it("shows the thought it is on, once it is finished", () => {
    expect(currentThought("The user wants a timer. I will start with the layout. Then the but")).toBe("I will start with the layout");
    expect(currentThought("**Planning the page**\n\nThe header goes first. Then")).toBe("Planning the page");
    expect(currentThought("Let me th")).toBeUndefined();
    expect(currentThought("const a = 1;\nfunction go() {\n}")).toBeUndefined();
    const long = currentThought(`${"This sentence simply goes on and on ".repeat(6)}. `)!;
    expect(long.length).toBeLessThanOrEqual(110);
    expect(long.endsWith("…")).toBe(true);
    expect(liveLabel([{ kind: "thinking", id: "t", text: "First, read the file. Then" }])).toBe("First, read the file");
    expect(liveLabel([{ kind: "thinking", id: "t", text: "Hm" }])).toBe("Thinking");
  });

  it("writes durations the way people say them", () => {
    expect([400, 12_000, 185_000, 3_720_000].map(duration)).toEqual(["0s", "12s", "3m 05s", "1h 02m"]);
  });
});
