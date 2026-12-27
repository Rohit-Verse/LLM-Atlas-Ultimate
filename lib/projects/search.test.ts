import { describe, expect, it } from "vitest";
import { pagesNamed, passagesOf, searchFiles, wordsOf } from "./search";

const filler = (n: number) => Array.from({ length: n }, (_, i) => `The committee met again on day ${i} and discussed the usual matters at length.`).join("\n");

describe("finding a passage", () => {
  it("finds the one line that has the answer in a long file, and says where it is", () => {
    const text = `${filler(400)}\nThe notice period is ninety days for either party.\n${filler(400)}`;
    const [best] = searchFiles([{ name: "contract.txt", text }], "How long is the notice period?");
    expect(best.text).toContain("ninety days");
    expect(best.where).toMatch(/^lines \d+ to \d+$/);
    expect(best.line).toBeGreaterThan(350);
  });

  it("names the page of a PDF", () => {
    const text = Array.from({ length: 100 }, (_, i) => `[Page ${i + 1}]\n${i === 89 ? "Turnover in Leipzig reached 4.2 million euros." : filler(5)}`).join("\n\n");
    const [best] = searchFiles([{ name: "report.pdf", text }], "turnover Leipzig");
    expect(best).toMatchObject({ file: "report.pdf", where: "page 90" });
    expect(searchFiles([{ name: "report.pdf", text }], "what does page 12 say about the committee")[0].where).toBe("page 12");
  });

  it("matches a word in its other forms, and without its accents", () => {
    const files = [{ name: "a.md", text: "Our policies on invoices" }, { name: "b.md", text: "Der Kaffee von José" }];
    expect(searchFiles(files, "invoice policy")[0].file).toBe("a.md");
    expect(searchFiles(files, "jose")[0].file).toBe("b.md");
  });

  it("understands how people name pages", () => {
    expect(pagesNamed("what is on page 90?")).toEqual([90]);
    expect(pagesNamed("pages 3 to 5 and p. 12")).toEqual([3, 4, 5, 12]);
    expect(pagesNamed("pages 3, 7 and 9")).toEqual([3, 7, 9]);
    expect(pagesNamed("the 2nd page of 1931")).toEqual([2]);
    expect(pagesNamed("a web page with 3 columns, a page 0")).toEqual([]);
  });

  it("prefers the file whose name says it", () => {
    const same = "Prices are listed below.";
    expect(searchFiles([{ name: "notes.md", text: same }, { name: "price-list.md", text: same }], "the price list")[0].file).toBe("price-list.md");
  });

  it("finds words written without spaces", () => {
    expect(wordsOf("東京都")).toEqual(["東京", "京都"]);
    expect(searchFiles([{ name: "x", text: "本社は東京都にあります" }], "東京")).toHaveLength(1);
  });

  it("finds nothing rather than something else", () => {
    expect(searchFiles([{ name: "a", text: "Apples and pears" }], "quantum")).toEqual([]);
    expect(searchFiles([{ name: "a", text: "Apples and pears" }], "what is the")).toEqual([]);
    expect(searchFiles([], "apples")).toEqual([]);
  });

  it("loses nothing of a file when it is cut up", () => {
    const text = `one\n${"x".repeat(5_000)}\ntwo`;
    const parts = passagesOf({ name: "a", text });
    expect(parts.map((p) => p.text).join("").replace(/\n/g, "")).toBe(text.replace(/\n/g, ""));
  });
});
