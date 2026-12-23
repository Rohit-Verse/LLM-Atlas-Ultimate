import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./index";
import { createThinkSplitter, mergeReasoningDetails, replayReasoning } from "./reasoning";

const CONVO: ChatMessage[] = [
  { role: "user", content: "go" },
  {
    role: "assistant",
    content: "",
    reasoning_content: "plan",
    reasoning_details: [{ type: "reasoning.text", text: "plan", signature: "s" }],
    tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" }, extra_content: { sig: 1 } }],
  },
  { role: "tool", tool_call_id: "c1", content: "r" },
  { role: "assistant", content: "done" },
];

describe("replayReasoning", () => {
  it("sends nothing to a provider that has no field for it", () => {
    const out = JSON.stringify(replayReasoning(CONVO, "groq"));
    expect(out).not.toMatch(/reasoning|extra_content/);
  });

  it("uses each provider's own field", () => {
    expect(replayReasoning(CONVO, "nvidia")[1]).toMatchObject({ reasoning_content: "plan" });
    const viaOpenRouter = replayReasoning(CONVO, "openrouter")[1] as unknown as Record<string, unknown>;
    expect(viaOpenRouter.reasoning_details).toHaveLength(1);
    expect(viaOpenRouter).not.toHaveProperty("reasoning_content");
    const plain = replayReasoning([{ role: "assistant", content: "x", reasoning_content: "p" }], "openrouter")[0];
    expect(plain).toEqual({ role: "assistant", content: "x", reasoning: "p" });
  });

  it("never leaves the field off a message DeepSeek will check", () => {
    const out = replayReasoning(CONVO, "deepseek");
    expect(out.filter((m) => m.role === "assistant").every((m) => !!m.reasoning_content)).toBe(true);
  });

  it("returns a call's signature only to Google", () => {
    expect(replayReasoning(CONVO, "google")[1].tool_calls?.[0].extra_content).toEqual({ sig: 1 });
    expect(replayReasoning(CONVO, "nvidia")[1].tool_calls?.[0]).not.toHaveProperty("extra_content");
  });

  it("does what a route was found to need over the provider's usual answer", () => {
    expect(replayReasoning(CONVO, "nvidia", "omit")[1]).not.toHaveProperty("reasoning_content");
    expect(replayReasoning(CONVO, "groq", "send")[3]).toMatchObject({ reasoning_content: " " });
  });

  it("does not change the caller's messages", () => {
    const before = JSON.stringify(CONVO);
    replayReasoning(CONVO, "groq");
    expect(JSON.stringify(CONVO)).toBe(before);
  });
});

describe("mergeReasoningDetails", () => {
  it("joins fragments of one block and keeps its signature", () => {
    const out = mergeReasoningDetails([], [
      { type: "reasoning.text", index: 0, text: "a" },
      { type: "reasoning.text", index: 0, text: "b", signature: null },
      { type: "reasoning.text", index: 0, signature: "s" },
      { type: "reasoning.encrypted", index: 1, data: "x" },
    ]);
    expect(out).toEqual([
      { type: "reasoning.text", index: 0, text: "ab", signature: "s" },
      { type: "reasoning.encrypted", index: 1, data: "x" },
    ]);
  });
});

describe("createThinkSplitter", () => {
  const drip = (s: string) => {
    const p = createThinkSplitter();
    let text = "";
    let reasoning = "";
    for (const ch of s) {
      const r = p.push(ch);
      text += r.text;
      reasoning += r.reasoning;
    }
    const r = p.flush();
    return { text: text + r.text, reasoning: reasoning + r.reasoning };
  };

  it("separates a leading block from the answer", () => {
    expect(drip("<think>\nhm < 3\n</think>\n\nIt is 4.")).toEqual({ text: "It is 4.", reasoning: "\nhm < 3\n" });
    expect(drip("[THINK]a[/THINK]b")).toEqual({ text: "b", reasoning: "a" });
  });

  it("streams an ordinary answer at once and unchanged", () => {
    expect(createThinkSplitter().push("Sure").text).toBe("Sure");
    expect(drip("  a < b, and <think> is a tag</think>")).toEqual({ text: "  a < b, and <think> is a tag</think>", reasoning: "" });
  });

  it("keeps thinking that never ended as thinking", () => {
    expect(drip("<think>still going")).toEqual({ text: "", reasoning: "still going" });
  });
});
