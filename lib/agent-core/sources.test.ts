import { describe, expect, it } from "vitest";
import { SourceBook } from "./sources";

const s = (url: string, title = url) => ({ title, url, snippet: "" });

describe("SourceBook", () => {
  it("gives a page one number for the whole turn, however its address is written", () => {
    const book = new SourceBook();
    expect([book.number(s("https://a.example/x")), book.number(s("https://b.example")), book.number(s("https://a.example/x/#part"))]).toEqual([1, 2, 1]);
    expect(book.list.map((x) => x.url)).toEqual(["https://a.example/x", "https://b.example"]);
  });

  it("goes on after the ones it was given", () => {
    const book = new SourceBook([s("https://a.example"), s("https://b.example")]);
    expect(book.number(s("https://c.example"))).toBe(3);
  });

  it("tells what this turn found from what an earlier answer had", () => {
    const book = new SourceBook();
    book.recall(s("https://old.example"));
    book.recall(s("https://both.example"));
    book.number(s("https://new.example"));
    expect(book.number(s("https://both.example"))).toBe(2);
    expect(book.list).toHaveLength(3);
    expect(book.found.map((x) => x.url)).toEqual(["https://both.example", "https://new.example"]);
  });

  it("keeps places inside Atlas apart", () => {
    const book = new SourceBook();
    expect([book.number(s("/news#a")), book.number(s("/news#b"))]).toEqual([1, 2]);
  });
});
