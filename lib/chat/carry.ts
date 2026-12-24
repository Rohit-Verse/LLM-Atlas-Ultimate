import type { Handover } from "@/lib/handoff/to-code";
import type { Attachment } from "./types";

/** What another page gives a new chat to begin with. */
export interface Carry {
  /** Goes with the first message, where the person can see it and take it out. */
  files?: Attachment[];
  /** Put in the message box, not sent. */
  draft?: string;
  /** The project it belongs to. */
  project?: string;
  /** For Code, which puts what it is given in the box to be read first: begin at once. */
  begin?: boolean;
  /** For Code: a chat goes on there. Run when it is clear that the task may begin. */
  handOver?: () => Promise<Handover>;
}

/** As much as a chat reads of one file (`MAX_CHARS` in attachments.ts, which brings the file readers with it). */
const MOST = 24_000;

/** Some text of a page, as a file a message can have. */
export function textFile(title: string, text: string): Attachment {
  const name = `${title.replace(/[\\/:*?"<>|\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Notes"}.md`;
  const file = new Blob([text], { type: "text/markdown" });
  const cut = text.length > MOST;
  return {
    id: crypto.randomUUID(),
    name,
    kind: "text",
    mime: "text/markdown",
    size: file.size,
    file,
    text: cut ? text.slice(0, MOST) : text,
    ...(cut ? { more: `${(text.length - MOST).toLocaleString("en-US")} more characters` } : {}),
  };
}

/** An attachment as the file it was, for who works with files. Nothing when only its text is left of it. */
export function fileOf(a: Attachment): File[] {
  if (a.file) return [new File([a.file], a.name, { type: a.mime })];
  // A small picture is kept as what is shown.
  const picture = /^data:([^;,]+);base64,(.*)$/s.exec(a.dataUrl ?? "");
  return picture ? [new File([Uint8Array.from(atob(picture[2]), (c) => c.charCodeAt(0))], a.name, { type: picture[1] })] : [];
}
