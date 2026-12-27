import { describe, expect, it } from "vitest";
import { approval, partsOf, statesOf, todosOf } from "./steps";

const PLAN = `**Goal:** a page for the bakery

1. **Make \`index.html\`** with the menu:
   - bread
   - cake
2. Style it in style.css

3) Try it on a phone

At the end there is one page.
1 is not a step here.`;

describe("the steps of a plan", () => {
  it("are found with what belongs to them, and the rest stays around them", () => {
    const parts = partsOf(PLAN);
    expect(parts.map((p) => p.kind)).toEqual(["text", "step", "step", "step", "text"]);
    expect(parts[1].text).toContain("- cake");
    expect(parts.at(-1)!.text).toMatch(/^At the end[\s\S]*not a step here\.$/);
  });

  it("begin the checklist, in plain words", () => {
    expect(todosOf(PLAN)).toEqual([
      { content: "Make index.html with the menu", status: "in_progress" },
      { content: "Style it in style.css", status: "pending" },
      { content: "Try it on a phone", status: "pending" },
    ]);
    expect(todosOf("1. Only this")).toEqual([]);
    expect(todosOf("```\n1. not\n2. these\n```")).toEqual([]);
  });

  it("are ticked by the checklist, whatever words it uses", () => {
    const steps = ["Make index.html with the menu", "Style it in style.css", "Try it on a phone"];
    const item = (text: string, state: "todo" | "doing" | "done") => ({ text, state });
    expect(statesOf(steps, [item("a", "done"), item("b", "doing"), item("c", "todo")])).toEqual(["done", "doing", "todo"]);
    expect(statesOf(steps, [item("Create index.html", "done"), item("Write the menu into index.html", "todo"), item("Write style.css", "done"), item("Test on a phone", "todo")])).toEqual(["doing", "done", "todo"]);
    expect(statesOf(steps, [])).toEqual(["todo", "todo", "todo"]);
  });

  it("are given to the model again only when the person changed them", () => {
    expect(approval("1. A", {}, false)).toEqual({ plan: "1. A", words: "The user approved the plan. " });
    const changed = approval("1. A", { plan: "1. B\n", feedback: "In blue" }, true);
    expect(changed.plan).toBe("1. B");
    expect(changed.words).toContain("changed the plan and approved it. This is the plan now:\n\n1. B");
    expect(changed.words).toContain("goes before what the plan says:\n\nIn blue");
    expect(changed.words).toContain("on your checklist already");
  });
});
