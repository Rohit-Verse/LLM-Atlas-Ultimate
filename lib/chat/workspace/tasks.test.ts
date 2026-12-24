import { describe, expect, it } from "vitest";
import { allDone, filesNamed, formatLedger, ledgerProgress, tasksFrom, tickWritten, todosFrom } from "./tasks";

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
    expect(todosFrom(tasksFrom("c1", todos))).toEqual(todos);
  });
});

describe("a list that follows the files", () => {
  const list = (...steps: string[]) => tasksFrom("c1", steps.map((content) => ({ content, status: "pending" as const })));
  const now = (steps: string[], written: Record<string, number>) => {
    const next = tickWritten(list(...steps), new Map(Object.entries(written)));
    return next && formatLedger(next);
  };

  it("knows which files a step is about", () => {
    expect(filesNamed("Write style.css (shared theme, layout)")).toEqual(["style.css"]);
    expect(filesNamed("Link `css/style.css` and script.js in index.html.")).toEqual(["css/style.css", "script.js", "index.html"]);
    expect(filesNamed("Save it as report.xlsx, then make a PDF")).toEqual(["report.xlsx"]);
    expect(filesNamed("Set up Node.js, e.g. version 1.2, from example.com")).toEqual([]);
  });

  it("is ticked off as they are written, and moves on to the next", () => {
    const steps = ["Write style.css", "Write index.html", "Check the links"];
    expect(now(steps, { "css/style.css": 1 })).toBe("1. [x] Write style.css\n2. [>] Write index.html\n3. [ ] Check the links");
    expect(now(steps, { "style.css": 1, "index.html": 1 })).toBe("1. [x] Write style.css\n2. [x] Write index.html\n3. [>] Check the links");
    expect(now(steps, { "menu.html": 1 })).toBeNull();
    expect(now(steps, {})).toBeNull();
  });

  it("takes two writings for two steps about one file, and all of them for a step about several", () => {
    const steps = ["Write index.html", "Add the form to index.html"];
    expect(now(steps, { "index.html": 1 })).toBe("1. [x] Write index.html\n2. [>] Add the form to index.html");
    expect(now(steps, { "index.html": 2 })).toBe("1. [x] Write index.html\n2. [x] Add the form to index.html");
    expect(now(["Write a.html and b.html"], { "a.html": 3 })).toBeNull();
    expect(now(["Write a.html and b.html"], { "a.html": 1, "b.html": 1 })).toContain("[x]");
  });

  it("is over when the work is, except for what could not be done", () => {
    const tasks = list("One", "Two");
    tasks[1] = { ...tasks[1], status: "blocked" };
    expect(allDone(tasks)?.map((t) => t.status)).toEqual(["done", "blocked"]);
    expect(allDone(allDone(tasks)!)).toBeNull();
  });
});
