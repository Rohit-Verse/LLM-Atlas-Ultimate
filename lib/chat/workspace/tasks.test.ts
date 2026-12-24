import { describe, expect, it } from "vitest";
import { formatLedger, ledgerProgress, tasksFrom } from "./tasks";

const todos = [
  { content: "Design", status: "completed" as const },
  { content: "Build", status: "in_progress" as const },
  { content: "Ship", status: "pending" as const },
];

describe("the checklist of a chat", () => {
  it("is stored in the order it was written", () => {
    const tasks = tasksFrom("c1", todos);
    expect(tasks.map((t) => [t.conversationId, t.title, t.status, t.order])).toEqual([
      ["c1", "Design", "done", 0],
      ["c1", "Build", "active", 1],
      ["c1", "Ship", "pending", 2],
    ]);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(3);
  });

  it("reads back with every state told apart", () => {
    const tasks = tasksFrom("c1", todos);
    tasks[2] = { ...tasks[2], status: "blocked", note: "waiting for the copy" };
    expect(formatLedger([tasks[2], tasks[0], tasks[1]])).toBe("1. [x] Design\n2. [>] Build\n3. [!] Ship (waiting for the copy)");
    expect(ledgerProgress(tasks)).toEqual({ done: 1, total: 3 });
    expect(formatLedger([])).toBe("");
  });
});
