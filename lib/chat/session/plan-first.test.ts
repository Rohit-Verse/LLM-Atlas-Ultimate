import { describe, expect, it, vi } from "vitest";
import { createPlanGate } from "./plan-first";

const PLAN = `Build a tip calculator that works on a phone.

1. Make one page with fields for the bill, the tip and the number of people.
2. Work out the tip and each person's share as the numbers change.
3. Check it with a bill of nothing and with one person.

At the end there is one file to open. I will try it with three different bills.`;

describe("plan first", () => {
  it("lets Atlas look but not change anything until the plan is approved", async () => {
    const gate = createPlanGate({ ask: async () => ({ approved: true }) });
    for (const [name, args] of [
      ["web_search", "{}"],
      ["read_project_file", "{}"],
      ["atlas_catalog", '{"command":"rank"}'],
      ["workspace", '{"command":"view","path":"/workspace/a.ts"}'],
      ["artifact", '{"command":"read"}'],
      ["ask_user", "{}"],
    ]) {
      expect(gate.refuse(name, args), name).toBeNull();
    }
    for (const [name, args] of [
      ["workspace", '{"command":"create","path":"/workspace/a.ts"}'],
      ["artifact", '{"command":"rewrite"}'],
      ["run_python", '{"code":"1"}'],
      ["memory", "not json"],
      // Looks, but is a list of work nobody has said yes to.
      ["todo_write", '{"todos":[]}'],
      ["mcp__gmail__send", '{"command":"list"}'],
    ]) {
      expect(gate.refuse(name, args), name).toContain("has not been approved");
    }
    expect(gate.planning).toBe(true);
    expect((await gate.propose(PLAN)).display).toBe("approved");
    expect(gate.planning).toBe(false);
    expect(gate.refuse("run_python", "{}")).toBeNull();
  });

  it("offers what is of use: before the yes what looks, after it everything but another plan", async () => {
    const gate = createPlanGate({ ask: async () => ({ approved: true }), connectorReads: (n) => n === "mcp__notion__search" });
    const all = ["web_search", "workspace", "ask_user", "exit_plan_mode", "mcp__notion__search", "run_python", "todo_write", "mcp__notion__create"];
    expect(all.filter(gate.offers)).toEqual(all.slice(0, 5));
    await gate.propose(PLAN);
    expect(all.filter(gate.offers)).toEqual(all.filter((n) => n !== "exit_plan_mode"));
  });

  it("lets a connector's reading tools through to their own question", () => {
    const gate = createPlanGate({ ask: async () => ({ approved: false }), connectorReads: (n) => n === "mcp__notion__search" });
    expect(gate.refuse("mcp__notion__search", "{}")).toBeNull();
    expect(gate.refuse("mcp__notion__create", "{}")).not.toBeNull();
  });

  it("hands back what the person wants different, and keeps planning", async () => {
    const onApproved = vi.fn();
    const gate = createPlanGate({ ask: async () => ({ approved: false, feedback: "Make it dark" }), onApproved });
    expect((await gate.propose(PLAN)).content).toContain("Make it dark");
    expect(gate.planning).toBe(true);
    expect(onApproved).not.toHaveBeenCalled();
  });

  it("puts a plan written as the answer to the person too", async () => {
    const ask = vi.fn(async () => ({ approved: true }));
    const gate = createPlanGate({ ask });
    expect(await gate.beforeFinish("Paris.")).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    expect(await gate.beforeFinish(PLAN)).toContain("approved the plan");
    expect(ask).toHaveBeenCalledWith(PLAN);
    // It is under way now; the closing text is not another plan.
    expect(await gate.beforeFinish(PLAN)).toBeNull();
  });

  it("does not take the thing itself for a plan", async () => {
    const ask = vi.fn(async () => ({ approved: true }));
    const gate = createPlanGate({ ask });
    const file = '```html path="index.html"\n<!DOCTYPE html>\n<p>Hi</p>\n```';
    expect(await gate.beforeFinish(`${PLAN}\n\n${file}`)).toEqual({ write: true });
    expect(ask).not.toHaveBeenCalled();
    await gate.propose(PLAN);
    expect(await gate.beforeFinish(file)).toBeNull();
  });

  it("ends the turn when the plan is neither approved nor commented on", async () => {
    const gate = createPlanGate({ ask: async () => ({ approved: false }) });
    expect(await gate.beforeFinish(PLAN)).toBeNull();
    expect((await gate.propose(PLAN)).content).toContain("Ask in one sentence");
  });
});
