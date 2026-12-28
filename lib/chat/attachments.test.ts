import { describe, it, expect, vi } from "vitest";
import {
  admitFiles,
  attachmentsToPromptText,
  beginning,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  MAX_CHARS,
  parseAttachment,
  rejectionAttachment,
  withOwnName,
  firstPages,
} from "./attachments";
import type { Attachment } from "./types";

const file = (name: string, size = 1024) => ({ name, size });

describe("admitFiles", () => {
  it("accepts an ordinary batch", () => {
    const r = admitFiles(0, [file("a.txt"), file("b.csv")]);
    expect(r.accepted).toHaveLength(2);
    expect(r.rejected).toEqual([]);
  });

  it("counts what is already attached", () => {
    const r = admitFiles(MAX_ATTACHMENTS - 1, [file("a.txt"), file("b.txt")]);
    expect(r.accepted.map((f) => f.name)).toEqual(["a.txt"]);
    expect(r.rejected).toHaveLength(1);
  });

  it("turns away an oversized file and says how big it was", () => {
    const r = admitFiles(0, [file("huge.bin", MAX_ATTACHMENT_BYTES + 1)]);
    expect(r.accepted).toEqual([]);
    expect(r.rejected[0].reason).toContain("MB");
  });

  // The failure this exists to prevent: reading a hundred dropped images into
  // data URLs on the main thread and only then discovering the request is too
  // large.
  it("caps a large drop and reports every file it turned away", () => {
    const batch = Array.from({ length: MAX_ATTACHMENTS + 5 }, (_, i) => file(`f${i}.png`));
    const r = admitFiles(0, batch);
    expect(r.accepted).toHaveLength(MAX_ATTACHMENTS);
    expect(r.rejected).toHaveLength(5);
    expect(r.rejected.every((x) => x.reason.includes(String(MAX_ATTACHMENTS)))).toBe(true);
  });

  // An oversized file must not consume one of the twenty slots on its way to
  // being refused.
  it("does not spend a slot on a file it rejected for size", () => {
    const r = admitFiles(MAX_ATTACHMENTS - 1, [
      file("huge.bin", MAX_ATTACHMENT_BYTES + 1),
      file("small.txt"),
    ]);
    expect(r.accepted.map((f) => f.name)).toEqual(["small.txt"]);
  });

  it("accepts a file exactly at the size limit", () => {
    expect(admitFiles(0, [file("edge.bin", MAX_ATTACHMENT_BYTES)]).accepted).toHaveLength(1);
  });

  it("handles an empty batch", () => {
    expect(admitFiles(0, [])).toEqual({ accepted: [], rejected: [] });
  });
});

describe("rejectionAttachment", () => {
  // Surfaced as a failed chip rather than dropped: a file that silently failed
  // to attach is one the user believes the model can see.
  it("reads as a failed attachment that says why", () => {
    const a = rejectionAttachment("big.zip", "is 40MB — the limit is 30MB per file");
    expect(a.failed).toBe(true);
    expect(a.text).toContain("big.zip");
    expect(a.text).toContain("40MB");
  });
});

describe("attachmentsToPromptText", () => {
  const att = (over: Partial<Attachment>): Attachment => ({
    id: "1",
    name: "a.txt",
    kind: "text",
    mime: "text/plain",
    size: 1,
    ...over,
  });

  it("wraps each textual attachment with its name and kind", () => {
    const out = attachmentsToPromptText([att({ name: "spec.md", kind: "text", text: "body" })]);
    expect(out).toContain('name="spec.md"');
    expect(out).toContain("body");
  });

  // Images travel as `image_url` parts, not as prompt text.
  it("leaves images out", () => {
    expect(attachmentsToPromptText([att({ kind: "image", dataUrl: "data:," })])).toBe("");
  });

  it("returns nothing for an empty list", () => {
    expect(attachmentsToPromptText([])).toBe("");
  });

  it("says what is missing, and where it is when Python is there", () => {
    const long = att({ name: "log.txt", text: "first", more: "90 more lines" });
    expect(attachmentsToPromptText([long])).toContain("first\n\n[90 more lines not shown here.]");
    expect(attachmentsToPromptText([long], true)).toContain("[90 more lines not shown here. Python has the whole file.]");
  });

  it("says where the rest of a searched file is", () => {
    const searched = att({ name: "book.pdf", kind: "pdf", text: "first", searched: true });
    expect(attachmentsToPromptText([searched])).toContain("search_documents");
  });

  it("mentions a file that is not text", () => {
    const zip = att({ name: "photos.zip", kind: "file" });
    expect(attachmentsToPromptText([zip])).toContain("It cannot be read here.");
    expect(attachmentsToPromptText([zip], true)).toContain("Python can open it.");
  });
});

describe("parseAttachment", () => {
  const read = (name: string, content: BlobPart, type = "") => parseAttachment(new File([content], name, { type }));

  it("keeps the file as it is beside what it says", async () => {
    const csv = 'city;"sold, all"\nOslo;9\n';
    const a = await read("sales.csv", csv, "text/csv");
    expect(a).toMatchObject({ name: "sales.csv", kind: "csv", mime: "text/csv", text: csv });
    expect(await a.file!.text()).toBe(csv);
  });

  it("shows the beginning of a long table, up to the end of a line", async () => {
    const rows = Array.from({ length: 5_000 }, (_, i) => `${i},some words here`);
    const a = await read("big.csv", `${rows.join("\n")}\n`);
    const shown = a.text!.split("\n");
    expect(a.text!.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(shown.at(-1)).toBe(rows[shown.length - 1]);
    expect(a.more).toBe(`${(5_000 - shown.length).toLocaleString("en-US")} more lines`);
    expect(a.file!.size).toBeGreaterThan(MAX_CHARS);
  });

  it("does not read out what is not text", async () => {
    const a = await read("photos.zip", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]));
    expect(a.kind).toBe("file");
    expect(a.text).toBeUndefined();
    expect(a.file!.size).toBe(8);
  });

  it("takes a drawing in SVG as text, which every model can read", async () => {
    expect(await read("logo.svg", "<svg/>", "image/svg+xml")).toMatchObject({ kind: "code", text: "<svg/>" });
  });

  it("does not take a damaged picture for one", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("no")));
    try {
      expect(await parseAttachment(new File(["nope"], "photo.png", { type: "image/png" }))).toMatchObject({ failed: true, name: "photo.png" });
      // Of a kind the browser does not know: Python may.
      expect(await parseAttachment(new File(["II*"], "scan.tiff", { type: "image/tiff" }))).toMatchObject({ kind: "file" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says why a file could not be read", async () => {
    const a = await read("notes.docx", "no zip");
    expect(a.failed).toBe(true);
    expect(a.text).toContain("notes.docx could not be read");
  });
});

describe("beginning", () => {
  it("cuts a text without lines where it has to", () => {
    expect(beginning("x".repeat(MAX_CHARS + 1))).toMatchObject({ more: "1 more character" });
    expect(beginning("short")).toEqual({ text: "short" });
  });
});

describe("withOwnName", () => {
  it("tells pasted pictures apart", () => {
    const named = (name: string) => ({ id: name, name, kind: "image", mime: "image/png", size: 1 }) as Attachment;
    const held = [named("image.png"), named("image-2.png")];
    expect(withOwnName(named("image.png"), held).name).toBe("image-3.png");
    expect(withOwnName(named("Makefile"), [named("Makefile")]).name).toBe("Makefile-2");
    expect(withOwnName(named("other.png"), held).name).toBe("other.png");
  });
});

describe("firstPages", () => {
  const book = Array.from({ length: 9 }, (_, i) => `[Page ${i + 1}]\n${"word ".repeat(40)}`).join("\n\n");
  it("ends with a whole page and counts the others", () => {
    const { text, more } = firstPages(book, 9, 700);
    expect(text).toMatch(/^\[Page 1\]/);
    expect(text).toContain("[Page 3]");
    expect(text).not.toContain("[Page 4]");
    expect(more).toBe("6 more pages");
  });
  it("is all of it when that fits", () => {
    expect(firstPages(book, 9, Infinity)).toEqual({ text: book });
  });
});
