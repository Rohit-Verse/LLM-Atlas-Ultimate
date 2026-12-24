import type { MessagePart } from "@/lib/agent-core/types";
import { readArgs } from "@/lib/conversation/tool-display";
import { blockKey, filesIn, isExcerpt, shownIn, titleIn, type ArtifactMatch } from "./artifact-extract";
import type { Artifact } from "./artifact-sandbox";
import { fileKind } from "./file-kinds";
import { resolveConfinedPath } from "./fs-commands";
import { partsOf, processParts, writtenText } from "./parts";
import type { ChatMessage } from "./types";
import { toRelativePath } from "./workspace/fs";
import { WORKSPACE_ROOT } from "./workspace/types";

/**
 * The files a reply made or changed: with its tool, and in its own text.
 *
 * Pure.
 */

function nameOf(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const at = resolveConfinedPath(raw, WORKSPACE_ROOT);
  return "path" in at && at.path !== WORKSPACE_ROOT ? toRelativePath(at.path) : undefined;
}

interface FileCall {
  command?: unknown;
  path?: string;
  from?: string;
  to?: string;
}
// A finished call is asked about again with every word that comes after it, and
// what it wrote can be a whole page.
const read = new Map<string, FileCall>();
function fileCall(raw: string): FileCall {
  const had = read.get(raw);
  if (had) return had;
  const args = readArgs(raw);
  const call = { command: args.command, path: nameOf(args.path), from: nameOf(args.old_path), to: nameOf(args.new_path) };
  if (read.size > 400) read.clear();
  read.set(raw, call);
  return call;
}

/** What a script wrote, as its result lists it. */
const savedBy = (p: Extract<MessagePart, { type: "tool" }>): string[] =>
  p.name === "run_python" ? (/^Saved: (.+)$/m.exec(p.result ?? "")?.[1].split(", ") ?? []).flatMap((f) => nameOf(f) ?? []) : [];

/** The ones its tools wrote. A file that they moved counts under its new name, one that they removed does not count. */
export function toolFiles(parts: readonly MessagePart[]): string[] {
  const made = new Set<string>();
  for (const p of parts) {
    if (p.type !== "tool") continue;
    for (const f of savedBy(p)) made.add(f);
    if (p.name !== "workspace" || p.status !== "done") continue;
    const { command, path, from, to } = fileCall(p.arguments);
    if (command === "rename") {
      const was = from ?? path;
      if (was) made.delete(was);
      if (to) made.add(to);
    } else if (path && command === "delete") made.delete(path);
    else if (path && command && command !== "view") made.add(path);
  }
  return [...made];
}

/**
 * The files whose newest state stands in the text, each once.
 *
 * What a tool did to one after that counts instead: the text has it as it was
 * before.
 */
export function textFiles(parts: readonly MessagePart[]): ArtifactMatch[] {
  const files = new Map<string, ArtifactMatch>();
  for (const p of parts) {
    if (p.type === "text") {
      for (const f of filesIn(p.text)) {
        files.delete(f.path);
        files.set(f.path, f);
      }
    } else if (p.type === "tool" && p.name === "run_python") {
      for (const f of savedBy(p)) files.delete(f);
    } else if (p.type === "tool" && p.name === "workspace" && p.status === "done") {
      const { command, path, from, to } = fileCall(p.arguments);
      if (command && command !== "view") for (const x of [path, from, to]) if (x) files.delete(x);
    }
  }
  return [...files.values()];
}

/** Files of which the text shows a few lines and no more, by name. */
export const shownFiles = (parts: readonly MessagePart[]): string[] => [...new Set(parts.flatMap((p) => (p.type === "text" ? shownIn(p.text).map((s) => s.path) : [])))];

/** The same for a reply. Its answer is read from `content`, which may have been put right since. */
export const filesInText = (m: ChatMessage) =>
  mayHoldFiles(m) ? textFiles([...processParts(partsOf(m)), { type: "text", text: m.content }]).filter((f) => !m.excerpts?.includes(blockKey(f))) : [];

/** Whether there is anything to look for in it, cheaply. */
export function mayHoldFiles(m: ChatMessage | undefined): m is ChatMessage {
  if (m?.role !== "assistant" || m.error) return false;
  return m.content.includes("```") || !!m.parts?.some((p) => (p.type === "text" && p.text.includes("```")) || (p.type === "tool" && (p.name === "workspace" || p.name === "run_python")));
}

const NONE: string[] = [];
// Asked again for every reply on each redraw. The answer only changes with the message.
const known = new WeakMap<ChatMessage, string[]>();

/** All of them, in the order they were first written. Spreadsheets, pictures and the like have their own list, `producedFiles`. */
export function madeFiles(m: ChatMessage): string[] {
  const had = known.get(m);
  if (had) return had;
  const apart = new Set(m.producedFiles?.map((f) => f.path));
  const made = mayHoldFiles(m)
    ? [...new Set([...toolFiles(partsOf(m)), ...filesIn(writtenText(m)).flatMap((f) => (m.excerpts?.includes(blockKey(f)) ? [] : [f.path]))])].filter((p) => !apart.has(p))
    : NONE;
  known.set(m, made);
  return made;
}

/** The call at the end of a reply that is still writing a file. */
function openCall(m: ChatMessage) {
  const last = m.parts?.findLast((p) => p.type === "tool");
  return last?.type === "tool" && last.name === "workspace" && (last.status === "writing" || last.status === "running") ? last : undefined;
}

/** All it made, and the file it is on. */
export function workedOn(m: ChatMessage): string[] {
  const made = madeFiles(m);
  const args = readArgs(openCall(m)?.arguments);
  const path = args.command === "create" || args.command === "append" ? nameOf(args.path) : undefined;
  return path && !made.includes(path) ? [...made, path] : made;
}

/**
 * The files of a reply that is still being written, as far as they are there.
 *
 * In its text, and in a call whose arguments are still arriving: a page is
 * worth watching while it grows, whichever way the model writes it. `now` is
 * what a file holds before the call adds to it.
 */
export function growingFiles(m: ChatMessage, now: (path: string) => string | undefined): Artifact[] {
  // Neither a part of a file shown under its name nor a copy of what a tool has just written is on its way to becoming it.
  const byTool = toolFiles(partsOf(m));
  const out: Artifact[] = filesInText(m).filter((f) => {
    const had = now(f.path) ?? "";
    return byTool.includes(f.path) ? had !== "" && f.code.length >= had.length : f.complete === false || !isExcerpt(f.code, had);
  });
  const call = openCall(m);
  if (call) {
    const args = readArgs(call.arguments);
    const path = nameOf(args.path);
    const text = args.command === "create" ? args.file_text : args.command === "append" && typeof args.append_text === "string" ? (now(path ?? "") ?? "") + args.append_text : undefined;
    if (path && typeof text === "string" && text.trim()) {
      const { kind, lang } = fileKind(path);
      out.push({ type: kind, lang, code: text, title: titleIn(path, text) ?? path, path, complete: false });
    }
  }
  return out;
}
