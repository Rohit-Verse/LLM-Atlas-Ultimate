import { describe, expect, it } from "vitest";
import { CUT_OFF, pickUp } from "./pick-up";
import type { MessagePart } from "./types";

const text = (t: string): MessagePart => ({ type: "text", text: t });
const thinking = (t: string): MessagePart => ({ type: "thinking", text: t });
const tool = (id: string, over: object = {}): MessagePart =>
  ({ type: "tool", id, name: "web_search", arguments: '{"search_query":"x"}', status: "done", result: `found ${id}`, ...over }) as MessagePart;

describe("pickUp", () => {
  it("puts the steps back the way the model saw them, and says which text broke off", () => {
    const p = pickUp([thinking("Look first."), text("Let me look."), tool("a"), tool("b"), thinking("Good."), text("The answer is")]);
    expect(p.messages).toEqual([
      {
        role: "assistant",
        content: "Let me look.",
        tool_calls: [
          { id: "a", type: "function", function: { name: "web_search", arguments: '{"search_query":"x"}' } },
          { id: "b", type: "function", function: { name: "web_search", arguments: '{"search_query":"x"}' } },
        ],
        reasoning_content: "Look first.",
      },
      { role: "tool", tool_call_id: "a", content: "found a" },
      { role: "tool", tool_call_id: "b", content: "found b" },
    ]);
    expect(p.cut).toBe("The answer is");
    expect(p.calls.map((c) => c.id)).toEqual(["a", "b"]);
    expect(p.parts).toHaveLength(6);
  });

  it("answers a call that was cut off, and forgets one that was still being written", () => {
    const p = pickUp([tool("a", { status: "running", result: undefined }), tool("b", { status: "writing", result: undefined, arguments: '{"sea' })]);
    expect(p.parts).toMatchObject([{ id: "a", status: "error", result: CUT_OFF }]);
    expect(p.messages).toHaveLength(2);
    // A second mail is worse than a question whether the first one went out.
    expect(p.messages[1].content).toContain("check that first");
    expect(p.cut).toBe("");
  });

  it("never sends arguments a provider would refuse", () => {
    expect(pickUp([tool("a", { arguments: "not json" })]).messages[0].tool_calls?.[0].function.arguments).toBe("{}");
  });

  it("keeps the conversation alternating when two texts follow each other", () => {
    const p = pickUp([text("I will look."), text("It says")]);
    expect(p.messages.map((m) => m.role)).toEqual(["assistant", "user"]);
    expect(p.cut).toBe("It says");
  });

  it("says that there is more to do after a text that was whole", () => {
    const p = pickUp([tool("a"), text("I have run out of steps.")], "Go on where you stopped.");
    expect(p.messages.slice(-2)).toEqual([
      { role: "assistant", content: "I have run out of steps." },
      { role: "user", content: "Go on where you stopped." },
    ]);
    expect(p.cut).toBe("");
    expect(p.parts).toHaveLength(2);
  });

  it("starts afresh when there is nothing but a thought", () => {
    expect(pickUp([thinking("Hm.")])).toEqual({ parts: [], messages: [], calls: [], cut: "" });
  });
});
