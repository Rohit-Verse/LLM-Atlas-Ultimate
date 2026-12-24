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
