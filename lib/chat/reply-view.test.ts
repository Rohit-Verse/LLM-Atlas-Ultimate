import { describe, expect, it } from "vitest";
import type { MessagePart } from "@/lib/agent-core/types";
import { exchangesOf, replyView } from "./reply-view";
import type { ChatMessage } from "./types";

const reply = (over: Partial<ChatMessage>): ChatMessage => ({ id: "m", role: "assistant", content: "", createdAt: 0, ...over });
const tool = (id: string, name = "web_search", over: object = {}): MessagePart =>
  ({ type: "tool", id, name, arguments: "{}", status: "done", result: "ok", ...over }) as MessagePart;
const text = (t: string): MessagePart => ({ type: "text", text: t });
const model = (id: string) => ({ kind: "model", id });
const page = '```html path="hello.html"\n<!DOCTYPE html><html><body>Hello</body></html>\n```';
const wrote = (id: string, args: object, over: object = {}) => tool(id, "workspace", { arguments: JSON.stringify(args), ...over });

describe("exchangesOf", () => {
  it("joins a question and its answer, and leaves a reply to a reply alone", () => {
    const m = (id: string, role: "user" | "assistant") => ({ id, role, content: "", createdAt: 0 }) as ChatMessage;
    const list = exchangesOf([m("q1", "user"), m("a1", "assistant"), m("second", "assistant"), m("q2", "user")]);
    expect(list.map((e) => [e.id, e.user?.id, e.reply?.id])).toEqual([
      ["q1", "q1", "a1"],
      ["second", undefined, "second"],
      ["q2", "q2", undefined],
    ]);
  });
});

describe("replyView", () => {
  it("keeps work and text in order and leaves the answer out of them", () => {
    const v = replyView(reply({ content: "It is 4.", parts: [text("Let me look."), tool("a"), tool("b"), text("It is 4.")] }));
    expect(v.blocks.map((b) => b.kind)).toEqual(["text", "steps"]);
    expect(v.answer).toBe("It is 4.");
    expect(v.failure).toBeUndefined();
  });

  it("does not say twice what was said before a tool that is still running, or was stopped there", () => {
    const parts = [text("Here is the page."), tool("a", "ask_user", { status: "running", result: undefined })];
    const v = replyView(reply({ content: "Here is the page.", parts }));
    expect(v.blocks.map((b) => b.kind)).toEqual(["text", "steps"]);
    expect(v.answer).toBe("");
    expect(v.begun).toBe(false);
    // A reply that is being carried on keeps the text it already had.
    expect(replyView(reply({ content: "First half. Here is the page.", parts })).answer.trim()).toBe("First half.");
    expect(replyView(reply({ content: "Done.", parts: [...parts, text("Done.")] }))).toMatchObject({ answer: "Done.", begun: true });
  });

  it("puts a card under the work that filled it", () => {
    const v = replyView(
      reply({
        content: "Done.",
        parts: [tool("a", "atlas_catalog", { card: { kind: "ranking", maxPrice: 1, license: "open", freeHere: false } }), text("And the news:"), tool("b", "atlas_news"), text("Done.")],
      }),
    );
    expect(v.blocks.map((b) => b.kind)).toEqual(["steps", "cards", "text", "steps"]);
    expect(v.cards).toHaveLength(1);
  });

  it("shows several single models side by side, where the last was found", () => {
    const v = replyView(reply({ content: "x", parts: [tool("a", "atlas_catalog", { card: model("one") }), text("next"), tool("b", "atlas_catalog", { card: model("two") }), text("x")] }));
    expect(v.blocks.map((b) => b.kind)).toEqual(["steps", "text", "steps", "cards"]);
    expect(v.cards).toEqual([{ kind: "compare", ids: ["one", "two"] }]);
  });

  it("ignores a card it cannot draw", () => {
    expect(replyView(reply({ content: "x", parts: [tool("a", "atlas_catalog", { card: { kind: "hologram" } }), text("x")] })).cards).toEqual([]);
  });

  it("takes what was built out of the text, wherever it was written", () => {
    const inAnswer = replyView(reply({ content: `Here it is.\n\n${page}` }));
    expect(inAnswer.answer).toBe("Here it is.");
    expect(inAnswer.made).toEqual(["hello.html"]);

    const before = replyView(reply({ content: "Built and checked.", parts: [text(`Here it is.\n\n${page}`), tool("a"), text("Built and checked.")] }));
    expect(before.made).toEqual(["hello.html"]);
    expect(before.blocks[0]).toMatchObject({ kind: "text", text: "Here it is." });
  });

  it("names what its tool wrote or changed, and not what it could not", () => {
    const change = { command: "str_replace", path: "index.html", old_str: "white", new_str: "black" };
    expect(replyView(reply({ content: "Made it dark.", parts: [wrote("a", change), text("Made it dark.")] })).made).toEqual(["index.html"]);
    expect(replyView(reply({ content: "No.", parts: [wrote("a", change, { status: "error" }), text("No.")] })).made).toEqual([]);
  });

  it("keeps what was said when a reply fails", () => {
    const v = replyView(reply({ content: "The model is overloaded.", error: true, parts: [tool("a"), text("The answer is prob")] }));
    expect(v.failure).toBe("The model is overloaded.");
    expect(v.answer).toBe("");
    expect(v.blocks.map((b) => b.kind)).toEqual(["steps", "text"]);
  });

  it("does not say an error twice", () => {
    const v = replyView(reply({ content: "No route.", error: true }));
    expect(v.blocks).toEqual([]);
    expect(v.failure).toBe("No route.");
  });
});
