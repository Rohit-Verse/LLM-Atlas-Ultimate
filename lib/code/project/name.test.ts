import { describe, expect, it } from "vitest";
import { projectNameFor } from "./name";

describe("projectNameFor", () => {
  it.each([
    ["Build me a kanban board with drag and drop", "Kanban board"],
    ["can you please create a simple todo app using React?", "Todo app"],
    ["I want to build an expense tracker, with charts", "Expense tracker"],
    ["Fix the login bug in auth.ts", "Fix the login bug"],
    ["snake game", "Snake game"],
    ["", "New project"],
    ["Make a", "New project"],
  ])("%s → %s", (task, name) => expect(projectNameFor(task)).toBe(name));

  it("cuts a long one between words", () => {
    const n = projectNameFor("Internationalisation dashboards everywhere across departments worldwide");
    expect(n.length).toBeLessThanOrEqual(36);
    expect(n).toBe("Internationalisation dashboards");
  });
});
