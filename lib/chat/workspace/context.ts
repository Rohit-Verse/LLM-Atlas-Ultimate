import { filesIn, replaceFiles } from "../artifact-extract";
import { atHandList, type FileAtHand } from "../files/at-hand";
import type { ChatMessage } from "../types";
import { toRelativePath } from "./fs";
import { formatLedger, ledgerProgress } from "./tasks";
import type { WorkspaceFile, WorkspaceSnapshot } from "./types";

/**
 * A chat's files, as the model sees them on every single turn.
 *
 * This is what lets it pick up work after compaction has folded away every
 * message that described it. Names and sizes, not contents: with the one
 * exception of the file on screen (see `openFileContext`), it reads a file
 * with the `workspace` tool when the turn calls for it.
 *
 * Hard-bounded. A block that grows with the build would quietly eat the context
 * window it is meant to protect.
 */

/** Ceiling on the whole block. ~600 tokens, spent once per request. */
export const WORKSPACE_CONTEXT_MAX_CHARS = 2400;

const MAX_FILES_LISTED = 40;
const MAX_TASKS_LISTED = 24;

/** Compose the block, or "" when the chat has made nothing. `beside` are the files the `workspace` tool does not have. */
export function buildWorkspaceContext(snap: WorkspaceSnapshot, open?: string, beside: readonly FileAtHand[] = []): string {
  const parts: string[] = [];

  if (snap.files.length) {
    const files = snap.files.map((f) => ({ path: toRelativePath(f.path), lines: f.content ? f.content.split("\n").length : 0 })).sort((a, b) => a.path.localeCompare(b.path));
    const shown = files.slice(0, MAX_FILES_LISTED);
    parts.push(
      [
        "## The files of this chat",
        ...shown.map((f) => `- ${f.path} (${f.lines} line${f.lines === 1 ? "" : "s"})${f.path === open ? ", open on the person's screen" : ""}`),
        ...(files.length > shown.length ? [`- and ${files.length - shown.length} more`] : []),
      ].join("\n"),
    );
  }

  if (beside.length) parts.push(`${snap.files.length ? "" : "## The files of this chat\n"}${atHandList(beside)}`);

  // One that is ticked off has nothing left to say, and reads like work to do again.
  if (snap.tasks.some((t) => t.status !== "done")) {
    const { done, total } = ledgerProgress(snap.tasks);
    const sorted = snap.tasks.slice().sort((a, b) => a.order - b.order);
    const more = sorted.length - MAX_TASKS_LISTED;
    parts.push(`## Your checklist, ${done} of ${total} done\n${formatLedger(sorted.slice(0, MAX_TASKS_LISTED))}${more > 0 ? `\nand ${more} more` : ""}`);
  }

  // Everything above is capped, so reaching this means a title was pathological.
  const text = parts.join("\n\n");
  return text.length <= WORKSPACE_CONTEXT_MAX_CHARS ? text : `${text.slice(0, WORKSPACE_CONTEXT_MAX_CHARS - 1).trimEnd()}…`;
}

/** A longer one is read with the tool, in the part that matters. */
const OPEN_FILE_MAX_CHARS = 14_000;

/**
 * The file on screen, in full.
 *
 * "Make it blue" is about this one, and nearly every follow-up is. Having its
 * text saves a round of asking for it, which on a free model is the longer half
 * of the wait.
 */
export function openFileContext(files: readonly WorkspaceFile[], open: string | undefined, history: readonly ChatMessage[]): string {
  const file = files.find((f) => toRelativePath(f.path) === open);
  if (!open || !file?.content.trim() || file.content.length > OPEN_FILE_MAX_CHARS) return "";
  // Still in the conversation, word for word.
  if (history.some((m) => m.role === "assistant" && filesIn(m.content).some((f) => f.path === open && same(f.code, file.content)))) return "";
  const fence = "`".repeat(Math.max(3, ...[...file.content.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `The text of ${open} as it is now:\n${fence}\n${file.content}\n${fence}`;
}

const same = (a: string, b: string) => a.trim() === b.trim();

/**
 * The conversation without code that is out of date.
 *
 * A page that was changed since is still in the reply that first wrote it. Left
 * there, the model edits what it reads, and the change does not fit the file.
 */
export function withoutOldCode(history: readonly ChatMessage[], files: readonly WorkspaceFile[]): ChatMessage[] {
  const now = new Map(files.map((f) => [toRelativePath(f.path), f.content]));
  return history.map((m) => {
    if (m.role !== "assistant" || !m.content.includes("```")) return m;
    const content = replaceFiles(m.content, (f) => {
      const current = now.get(f.path);
      return current === undefined || same(current, f.code) ? null : `(${f.path}, as it was then. It was changed since.)`;
    });
    return content === m.content ? m : { ...m, content };
  });
}
