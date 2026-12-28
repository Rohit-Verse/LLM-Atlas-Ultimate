"use client";

/**
 * What a person attaches to a message.
 *
 * The message has the beginning of what it says. The file itself is kept whole
 * beside it (`attachment-files.ts`): for what comes after (`files/long.ts`), for
 * Python, and for taking it back.
 */

import { parseOffThread } from "./files/parse-client";
import { textOf } from "./files/parse-core";
import { pageMark, pdfText } from "./files/pdf";
import { uuid, type Attachment, type AttachmentKind } from "./types";

/** As much of one file as the message keeps. */
export const MAX_CHARS = 24_000;

const KINDS: Record<string, AttachmentKind> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
  csv: "csv",
  tsv: "csv",
  xlsx: "xlsx",
  xlsm: "xlsx",
  xls: "xlsx",
  ods: "xlsx",
};
const CODE = new Set(
  "js jsx mjs ts tsx py rb go rs java c h cpp cs php swift kt sh sql json yaml yml toml html css scss vue svelte svg xml dart lua r ipynb".split(" "),
);

function kindOf(file: File): AttachmentKind {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (KINDS[ext]) return KINDS[ext];
  // A drawing in SVG is text to a model. As a picture no host takes it.
  if (CODE.has(ext)) return "code";
  if (file.type.startsWith("image/")) return "image";
  return file.type === "application/pdf" ? "pdf" : "text";
}

// ── Reading ─────────────────────────────────────────────────────────────────

const count = (n: number, what: string) => `${n.toLocaleString("en-US")} more ${what}${n === 1 ? "" : "s"}`;

/** The beginning of a long text, up to the end of a line, and how much more there is. */
export function beginning(text: string, most = MAX_CHARS): Pick<Attachment, "text" | "more"> {
  if (text.length <= most) return { text };
  const line = text.lastIndexOf("\n", most);
  if (line < most / 2) return { text: text.slice(0, most), more: count(text.length - most, "character") };
  return { text: text.slice(0, line), more: count(text.slice(line + 1).trimEnd().split("\n").length, "line") };
}

/** The same for a PDF, up to the end of a page. */
export function firstPages(text: string, pages: number, most: number): Pick<Attachment, "text" | "more"> {
  if (text.length <= most) return { text };
  for (let at = text.lastIndexOf("\n\n[Page ", most); at > 0; at = text.lastIndexOf("\n\n[Page ", at - 1)) {
    const n = Number(/^\[Page (\d+)\]/.exec(text.slice(at + 2, at + 20))?.[1]);
    // Such a line can stand in the words of a page as well.
    if (n && text.startsWith(pageMark(n), at + 2)) return { text: text.slice(0, at), more: count(pages - n + 1, "page") };
  }
  return beginning(text, most);
}

async function readPdf(bytes: ArrayBuffer, most: number): Promise<Pick<Attachment, "text" | "more" | "pages" | "scans">> {
  const { text, pages, scans } = await pdfText(bytes);
  const about = { pages, ...(scans.length ? { scans } : {}) };
  if (scans.length === pages) return { ...about, text: "This PDF has no text in it: its pages are pictures." };
  return { ...about, ...firstPages(text, pages, most) };
}

const dataUrlOf = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** What a model looks at. More is only slower to send, and some hosts turn it away. */
const MOST_EDGE = 2_048;
const MOST_PICTURE_BYTES = 1_000_000;
const SEEN = /^image\/(png|jpeg|webp|gif)$/;

/** A picture as a model can take it, or null when it is of a kind that this browser cannot open. Throws for one that is damaged. */
export async function asPicture(file: File): Promise<{ dataUrl: string; smaller: boolean } | null> {
  const opens = typeof createImageBitmap === "function";
  const image = opens ? await createImageBitmap(file).catch(() => null) : null;
  if (!image && opens && SEEN.test(file.type)) throw new Error("the picture is damaged, or not a picture");
  if (!image) return SEEN.test(file.type) ? { dataUrl: await dataUrlOf(file), smaller: false } : null;
  const scale = Math.min(1, MOST_EDGE / Math.max(image.width, image.height));
  if (SEEN.test(file.type) && scale === 1 && file.size <= MOST_PICTURE_BYTES) return { dataUrl: await dataUrlOf(file), smaller: false };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  // A screenshot is small as it is and stays sharp; a photo is not.
  const sharp = canvas.toDataURL("image/png");
  return { dataUrl: sharp.length * 0.75 <= MOST_PICTURE_BYTES ? sharp : canvas.toDataURL("image/jpeg", 0.9), smaller: true };
}

/** Never throws: what cannot be read is attached with the reason. `most` is `Infinity` for a file that is searched rather than read out. */
export async function parseAttachment(file: File, most = MAX_CHARS): Promise<Attachment> {
  const kind = kindOf(file);
  const base = { id: uuid(), name: file.name, kind, mime: file.type || "application/octet-stream", size: file.size };
  try {
    // From here on it no longer matters what becomes of it on the person's disk.
    const bytes = await file.arrayBuffer();
    const whole = new Blob([bytes], { type: base.mime });
    const kept = { ...base, file: whole };
    if (kind === "image") {
      const picture = await asPicture(file);
      if (!picture) return { ...kept, kind: "file" };
      return { ...(picture.smaller ? kept : base), dataUrl: picture.dataUrl };
    }
    if (kind === "pdf") return { ...kept, ...(await readPdf(bytes, most)) };
    const text = kind === "docx" || kind === "xlsx" || kind === "pptx" ? await parseOffThread(kind, bytes) : textOf(bytes);
    if (text === null) return { ...kept, kind: "file" };
    return { ...kept, ...beginning(text || "(empty file)", most) };
  } catch (e) {
    return { ...base, failed: true, text: `${file.name} could not be read: ${(e as Error).message}` };
  }
}

// ── What is taken ───────────────────────────────────────────────────────────

/** What the other assistants accept. */
export const MAX_ATTACHMENTS = 20;
export const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024;

export interface AdmissionResult<T> {
  accepted: T[];
  /** What was turned away, with a sentence for the user. */
  rejected: { name: string; reason: string }[];
}

/**
 * Which files of a batch may be attached, decided before any of them is read.
 * What is turned away is named: a file that silently failed to attach is one
 * the person believes the model can see.
 */
export function admitFiles<T extends { name: string; size: number }>(
  existingCount: number,
  incoming: T[],
): AdmissionResult<T> {
  const accepted: T[] = [];
  const rejected: AdmissionResult<T>["rejected"] = [];
  let count = existingCount;

  for (const file of incoming) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      rejected.push({
        name: file.name,
        reason: `is ${(file.size / 1024 / 1024).toFixed(0)}MB — the limit is ${MAX_ATTACHMENT_BYTES / 1024 / 1024}MB per file`,
      });
      continue;
    }
    if (count >= MAX_ATTACHMENTS) {
      rejected.push({
        name: file.name,
        reason: `would be attachment ${count + 1} — the limit is ${MAX_ATTACHMENTS} per message`,
      });
      continue;
    }
    accepted.push(file);
    count++;
  }

  return { accepted, rejected };
}

/** A rejected file, as an attachment chip that says why. */
export function rejectionAttachment(name: string, reason: string): Attachment {
  return {
    id: uuid(),
    name,
    kind: "text",
    mime: "text/plain",
    size: 0,
    failed: true,
    text: `${name} was not attached — it ${reason}.`,
  };
}

/** The same file under a name no other has. Pasted pictures are all called "image.png". */
export function withOwnName(att: Attachment, others: readonly Attachment[]): Attachment {
  const taken = new Set(others.map((o) => o.name));
  const [, stem, ext] = /^(.*?)(\.[^.]*)?$/s.exec(att.name)!;
  let name = att.name;
  for (let n = 2; taken.has(name); n++) name = `${stem}-${n}${ext ?? ""}`;
  return name === att.name ? att : { ...att, name };
}

// ── What the model gets ─────────────────────────────────────────────────────

/** What has more to it than the text that is taken from it. */
const ONLY_TEXT_OF = new Set<Attachment["kind"]>(["pdf", "docx", "xlsx", "pptx"]);

/** The files of a message as text. Pictures travel beside it. */
export function attachmentsToPromptText(atts: readonly Attachment[], python = false): string {
  return atts
    .filter((a) => a.kind !== "image" && (a.text || a.kind === "file"))
    .map((a) => {
      if (a.pointed) return a.text;
      const note =
        a.kind === "file"
          ? `[This is not text.${python ? " Python can open it." : " It cannot be read here."}]`
          : a.searched
            ? "[This is only the beginning. Look for the rest with search_documents, or read on with read_document.]"
          : a.more
            ? `[${a.more} not shown here.${python ? ` Python has the whole file${a.kind === "pdf" ? ": read it with pypdf" : ""}.` : ""}]`
            : python && ONLY_TEXT_OF.has(a.kind) && "[This is only the text in it. To change it, open the file itself in Python by its name, so that its formats, formulas and pictures stay.]";
      return `<attachment name="${a.name}" type="${a.kind}">\n${[a.text, note].filter(Boolean).join("\n\n")}\n</attachment>`;
    })
    .join("\n\n");
}
