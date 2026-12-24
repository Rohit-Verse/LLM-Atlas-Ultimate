import { PRODUCT, sourceName, validFencePath } from "../artifact-extract";
import { uuid, type TodoItem } from "../types";
import type { TaskStatus, WorkspaceTask } from "./types";

/**
 * The checklist of a chat, as it is stored and as the model reads it back.
 *
 * It is what makes long work resumable. A file tells what exists; the list
 * tells what it was for and what is left, which is exactly what a model
 * rejoining a summarised conversation has no other way to learn. Pure.
 */

const STATUS: Record<TodoItem["status"], TaskStatus> = {
  pending: "pending",
  in_progress: "active",
  completed: "done",
};

/** What `todo_write` was given, to be stored. It sends the whole list every time. */
export function tasksFrom(conversationId: string, todos: readonly TodoItem[]): WorkspaceTask[] {
  return todos.map((t, order) => ({ id: uuid(), conversationId, title: t.content, status: STATUS[t.status], order }));
}

const SHOWN: Record<TaskStatus, TodoItem["status"]> = { pending: "pending", blocked: "pending", active: "in_progress", done: "completed" };

/** The list as it is shown with a reply. */
export const todosFrom = (tasks: readonly WorkspaceTask[]): TodoItem[] =>
  [...tasks].sort((a, b) => a.order - b.order).map((t) => ({ content: t.title, status: SHOWN[t.status] }));

/** What is made with a script rather than written. */
const MADE = /\.(?:xlsx?|docx?|pptx?|pdf|png|jpe?g|gif|webp|avif|zip|parquet|epub|ics|wav|mp3|mp4)$/i;

/** The files a step is about, by the names in it. */
export const filesNamed = (step: string): string[] =>
  step.split(/[\s,;:()"'`]+/).flatMap((w) => {
    const word = w.replace(/[.]+$/, "");
    if (PRODUCT.test(word)) return [];
    return sourceName(word) ?? (MADE.test(word) ? (validFencePath(word) ?? []) : []);
  });

/** A step says "style.css" and may mean "css/style.css". */
export const isFile = (name: string, path: string): boolean => path === name || path.endsWith(`/${name}`);

export const isOpen = (t: WorkspaceTask): boolean => t.status === "pending" || t.status === "active";

/**
 * The list with the steps ticked off whose files are written, or null when
 * that changes nothing. `written` says how often each file was.
 *
 * A model that writes five files in one reply has no moment in between to say
 * where it is. Its list then stood at nothing, it was sent back to do the
 * steps, and wrote all five again. Two steps about the same file take two
 * writings: the second is not done with the first.
 */
export function tickWritten(tasks: readonly WorkspaceTask[], written: ReadonlyMap<string, number>): WorkspaceTask[] | null {
  const times = new Map(written);
  let ticked = false;
  const next = [...tasks].sort((a, b) => a.order - b.order).map((t) => {
    const paths = filesNamed(t.title).map((n) => [...times.keys()].find((p) => isFile(n, p) && times.get(p)));
    if (!paths.length || !paths.every(Boolean)) return t;
    for (const p of new Set(paths as string[])) times.set(p, times.get(p)! - 1);
    if (!isOpen(t)) return t;
    ticked = true;
    return { ...t, status: "done" as const };
  });
  if (!ticked) return null;
  // The one it is on now is the first that is left.
  if (!next.some((t) => t.status === "active")) {
    const at = next.findIndex((t) => t.status === "pending");
    if (at >= 0) next[at] = { ...next[at], status: "active" };
  }
  return next;
}

/** The list of work that is over, or null when it says so already. */
export const allDone = (tasks: readonly WorkspaceTask[]): WorkspaceTask[] | null =>
  tasks.some(isOpen) ? tasks.map((t) => (isOpen(t) ? { ...t, status: "done" as const } : t)) : null;

const MARK: Record<TaskStatus, string> = { done: "x", active: ">", blocked: "!", pending: " " };

/** One line per step. */
export function formatLedger(tasks: readonly WorkspaceTask[]): string {
  return [...tasks]
    .sort((a, b) => a.order - b.order)
    .map((t, i) => `${i + 1}. [${MARK[t.status]}] ${t.title}${t.note ? ` (${t.note})` : ""}`)
    .join("\n");
}

export function ledgerProgress(tasks: readonly WorkspaceTask[]): { done: number; total: number } {
  return { done: tasks.filter((t) => t.status === "done").length, total: tasks.length };
}
