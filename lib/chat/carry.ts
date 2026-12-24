import type { Attachment } from "./types";

/** What another page gives a new chat to begin with. */
export interface Carry {
  /** Goes with the first message, where the person can see it and take it out. */
  files?: Attachment[];
  /** Put in the message box, not sent. */
  draft?: string;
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
