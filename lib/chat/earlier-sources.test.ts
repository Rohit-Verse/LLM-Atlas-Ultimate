import { describe, expect, it } from "vitest";
import { SourceBook } from "@/lib/agent-core/sources";
import { MOST_RECALLED, recallSources } from "./earlier-sources";
import type { ChatMessage } from "./types";

const page = (n: number) => ({ title: `Page ${n}`, url: `https://${n}.example`, snippet: "" });
const answer = (id: string, content: string, pages: number[]): ChatMessage => ({ id, role: "assistant", content, sources: pages.map(page), createdAt: 0 });

describe("recallSources", () => {
  it("gives one page one number, whichever answer cited it", () => {
    const r = recallSources([answer("a", "One [1], two [2].", [1, 2]), answer("b", "Two again [1], and `items[1]`.", [2])], new SourceBook());
    expect(r.history.map((m) => m.content)).toEqual(["One [1], two [2].", "Two again [2], and `items[1]`."]);
    expect(r.block.split("\n").slice(1)).toEqual(["[1] Page 1 — https://1.example", "[2] Page 2 — https://2.example"]);
  });

  it("tells only of pages an answer really cited", () => {
    const book = new SourceBook();
    expect(recallSources([answer("a", "Nothing cited here.", [1, 2])], book).block).toBe("");
    expect(book.list).toEqual([]);
  });

  it("takes the marks out of answers that are too long ago", () => {
    const many = Array.from({ length: MOST_RECALLED }, (_, i) => i + 1);
    const r = recallSources([answer("old", "Long ago [1].", [900]), answer("new", "Recent [1].", many)], new SourceBook());
    expect(r.history.map((m) => m.content)).toEqual(["Long ago.", "Recent [1]."]);
    expect(r.block).not.toContain("900");
  });

  it("leaves questions and answers without sources as they are", () => {
    const q: ChatMessage = { id: "q", role: "user", content: "See [1]?", sources: [page(1)], createdAt: 0 };
    expect(recallSources([q], new SourceBook()).history[0]).toBe(q);
  });
});
