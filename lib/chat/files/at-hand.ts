/**
 * The files of a chat that the `workspace` tool does not have: what the person
 * attached, and what tools made that is not text.
 *
 * The model has to be told that they are there. Asked for one more column in an
 * Excel file, it looked through the list, did not find it, and typed the
 * workbook anew from its text, without the formulas and formats it had.
 */
import type { ChatMessage } from "../types";
import { sizeText } from "./size";

export interface FileAtHand {
  path: string;
  size: number;
  /** Where it comes from. A tool made it when nothing is said. */
  from?: "message" | "project";
}

const MOST_NAMED = 20;

/** Those of the messages that lead here. Where a name was used twice, the later one. */
export function filesAtHand(messages: readonly ChatMessage[]): FileAtHand[] {
  const files = new Map<string, FileAtHand>();
  for (const m of messages) {
    for (const a of m.attachments ?? []) if (!a.failed && !a.pointed && a.kind !== "image") files.set(a.name, { path: a.name, size: a.size, from: "message" });
    for (const f of m.producedFiles ?? []) files.set(f.path, { path: f.path, size: f.size });
  }
  return [...files.values()];
}

/** The list as the model reads it, or "" when there is nothing. */
export function atHandList(files: readonly FileAtHand[]): string {
  if (!files.length) return "";
  const more = files.length - MOST_NAMED;
  return [
    "In the working directory of `run_python`, which opens and changes them:",
    ...files.slice(-MOST_NAMED).map((f) => `- ${f.path} (${f.from === "message" ? "attached" : f.from === "project" ? "from the project" : "made here"}, ${sizeText(f.size)})`),
    ...(more > 0 ? [`- and ${more} more`] : []),
  ].join("\n");
}
