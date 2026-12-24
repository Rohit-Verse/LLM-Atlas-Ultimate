import { describe, expect, it } from "vitest";
import type { MessagePart } from "@/lib/agent-core/types";
import { partsOf, processParts, settleParts, snapshotParts, writtenText } from "./parts";

const tool = (id: string, status: "writing" | "running" | "done" | "error" = "done"): MessagePart => ({
  type: "tool",
  id,
  name: "web_search",
  arguments: "{}",
  status,
  ...(status === "done" ? { result: "r" } : {}),
});

describe("partsOf", () => {
  it("returns stored parts untouched", () => {
    const parts: MessagePart[] = [{ type: "text", text: "hi" }];
    expect(partsOf({ content: "ignored", parts })).toBe(parts);
  });

  it("reconstructs a message written before parts existed", () => {
    expect(
      partsOf({
        content: "The answer.",
        reasoning: "hmm",
        toolCalls: [{ id: "c1", name: "web_search", arguments: '{"q":"x"}', result: "found" }],
      }),
    ).toEqual([
      { type: "thinking", text: "hmm" },
      { type: "tool", id: "c1", name: "web_search", arguments: '{"q":"x"}', status: "done", result: "found" },
      { type: "text", text: "The answer." },
    ]);
  });

  it("shows a legacy call with no result as still running", () => {
    expect(partsOf({ content: "", toolCalls: [{ id: "c1", name: "t" }] })).toEqual([
      { type: "tool", id: "c1", name: "t", arguments: "", status: "running" },
    ]);
  });

  it("is empty for an empty message, and ignores an empty parts array", () => {
    expect(partsOf({ content: "" })).toEqual([]);
    expect(partsOf({ content: "x", parts: [] })).toEqual([{ type: "text", text: "x" }]);
  });
});

describe("processParts", () => {
  it("keeps everything except the final answer", () => {
    const parts: MessagePart[] = [
      { type: "thinking", text: "t" },
      { type: "text", text: "Let me look." },
      tool("c1"),
      { type: "text", text: "Here it is." },
    ];
    expect(processParts(parts)).toEqual(parts.slice(0, 3));
  });

  it("treats text followed by a tool as preamble, even when it is the last text", () => {
    const parts: MessagePart[] = [{ type: "text", text: "Checking." }, tool("c1", "running")];
    expect(processParts(parts)).toEqual(parts);
  });

  it("is empty for a plain answer", () => {
    expect(processParts([{ type: "text", text: "Just an answer." }])).toEqual([]);
  });

  it("leaves images to the attachment strip", () => {
    expect(processParts([{ type: "image", url: "https://x/y.png" }, { type: "text", text: "a" }])).toEqual([]);
  });
});

describe("snapshotParts", () => {
  it("copies each part, so later mutation by the loop cannot reach the store", () => {
    const live: MessagePart[] = [tool("c1", "running")];
    const snap = snapshotParts(live);
    (live[0] as { status: string }).status = "done";
    expect(snap[0]).toMatchObject({ status: "running" });
  });
});

describe("settleParts", () => {
  it("fails calls that were mid-run and drops ones that were never finished being written", () => {
    const out = settleParts([tool("a"), tool("b", "running"), tool("c", "writing"), { type: "text", text: "x" }]);
    expect(out.map((p) => (p.type === "tool" ? `${p.id}:${p.status}` : p.type))).toEqual(["a:done", "b:error", "text"]);
    expect(out[1]).toMatchObject({ result: "Interrupted before it finished." });
  });
});

describe("processParts while there is no answer", () => {
  it("counts what was said last as part of the work", () => {
    const parts: MessagePart[] = [{ type: "text", text: "I got this far." }, { type: "thinking", text: "Go on." }];
    expect(processParts(parts, "").map((p) => p.type)).toEqual(["text", "thinking"]);
    expect(processParts(parts, "I got this far.").map((p) => p.type)).toEqual(["thinking"]);
    expect(writtenText({ content: "", parts })).toBe("I got this far.");
  });
});

describe("writtenText", () => {
  it("has the page a model wrote before it reached for a tool", () => {
    const parts: MessagePart[] = [{ type: "text", text: "```html\n<h1>Hi</h1>\n```" }, tool("c1"), { type: "text", text: "Done." }];
    expect(writtenText({ content: "Done.", parts })).toBe("```html\n<h1>Hi</h1>\n```\n\nDone.");
  });

  it("is the answer alone when nothing came before it", () => {
    expect(writtenText({ content: "Just this." })).toBe("Just this.");
    const parts: MessagePart[] = [{ type: "text", text: "Said once." }, { type: "tool", id: "t", name: "ask_user", arguments: "{}", status: "running" }];
    expect(writtenText({ content: "Said once.", parts })).toBe("Said once.");
  });
});
