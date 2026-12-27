import { describe, expect, it } from "vitest";
import type { Attachment, ChatMessage } from "@/lib/chat/types";
import { longFiles, pagesToShow, pdfsOf } from "./long";

const page = (n: number) => `[Page ${n}]\n${n === 90 ? "The bridge at Orrin was opened by Ada Quill in 1931." : `Page ${n} is about the weather of year ${1800 + n}. ${"It rained for most of the spring. ".repeat(40)}`}`;
const BOOK = Array.from({ length: 100 }, (_, i) => page(i + 1)).join("\n\n");
const pdf = (over: Partial<Attachment> = {}): Attachment => ({ id: "p", name: "book.pdf", kind: "pdf", mime: "application/pdf", size: 9, text: BOOK.slice(0, 20_000), more: "85 more pages", pages: 100, ...over });
const said = (content: string, ...attachments: Attachment[]): ChatMessage => ({ id: "m", role: "user", content, createdAt: 1, attachments });
const whole = async () => BOOK;

describe("longFiles", () => {
  it("finds page 90 of a hundred for a question about it", async () => {
    const got = await longFiles([said("", pdf())], "Who opened the bridge? It is on page 90.", 128_000, whole);
    expect(got.block).toContain("Ada Quill");
    expect(got.block).toContain('part="page 90"');
    expect(got.toSearch).toEqual([{ name: "book.pdf", text: BOOK }]);
    const sent = got.history[0].attachments![0];
    expect(sent.searched).toBe(true);
    expect(sent.text!.length).toBeLessThan(6_100);
  });

  it("finds it by what it is about, without the page", async () => {
    expect((await longFiles([said("", pdf())], "Who opened the bridge at Orrin?", 128_000, whole)).block).toContain("Ada Quill");
  });

  it("gives all of what fits, and then there is nothing to search", async () => {
    const short = BOOK.slice(0, 30_000);
    const got = await longFiles([said("", pdf())], "What is on page 3?", 128_000, async () => short);
    expect(got.toSearch).toEqual([]);
    expect(got.block).toBe("");
    expect(got.history[0].attachments![0]).toMatchObject({ text: short, more: undefined });
  });

  it("gives all of a longer one to sum it up, where the model has the room", async () => {
    expect((await longFiles([said("", pdf())], "Summarise it", 1_000_000, whole)).toSearch).toEqual([]);
    expect((await longFiles([said("", pdf())], "Summarise it", 32_000, whole)).block).toContain("read it through");
  });

  it("leaves what is short, failed, or no longer here as it was", async () => {
    const history = [said("", pdf({ more: undefined }), pdf({ id: "q", name: "x.pdf", failed: true }))];
    expect((await longFiles(history, "?", 128_000, whole)).history).toBe(history);
    const got = await longFiles([said("", pdf())], "page 90?", 128_000, async () => undefined);
    expect(got.history[0].attachments![0].more).toBe("85 more pages");
    expect(got.toSearch).toEqual([]);
  });
});

describe("pagesToShow", () => {
  it("shows the pages that are named, and no more than a few", () => {
    expect(pagesToShow(pdf(), "What does the table on page 90 say?")).toEqual([90]);
    expect(pagesToShow(pdf(), "Compare pages 3 to 20")).toEqual([3, 4, 5, 6]);
    expect(pagesToShow(pdf(), "What is on page 400?")).toEqual([]);
  });

  it("shows what a question about something drawn is about", () => {
    expect(pagesToShow(pdf(), "Is there a picture of the bridge at Orrin?", BOOK)).toContain(90);
    expect(pagesToShow(pdf(), "Who opened the bridge at Orrin?", BOOK)).toEqual([]);
  });

  it("shows the pages that have no words", () => {
    expect(pagesToShow(pdf({ scans: [2, 7] }), "What is this?")).toEqual([2, 7]);
  });

  it("takes the later of two files with one name", () => {
    expect(pdfsOf([said("", pdf()), said("", pdf({ id: "later" }))]).map((p) => p.id)).toEqual(["later"]);
  });
});
