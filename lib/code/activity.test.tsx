import { describe, expect, it } from "vitest";
import { codeActivity } from "./activity";

const task = { running: true, project: { id: "p1", name: "Shop" }, sessionId: "t1", pendingApproval: null, pendingPlan: null, pendingQuestion: null, waiting: null } as unknown as Parameters<typeof codeActivity>[0];

describe("what the menu says about Code", () => {
  it("shows the task at work, with an address that opens it", () => {
    expect(codeActivity(task, "Fix the cart")).toEqual([{ id: "code:p1:t1", title: "Fix the cart", note: "Working on the code", href: "/code/p1?task=t1" }]);
  });

  it("says what it is held up by, and first of all that it waits for the person", () => {
    const held = { ...task, waiting: { text: "Trying another model" } };
    expect(codeActivity(held, "x")[0].note).toBe("Trying another model");
    expect(codeActivity({ ...held, pendingPlan: { plan: "" } }, "x")[0]).toMatchObject({ note: "Has a plan for you to read", waiting: true });
  });

  it("is quiet when nothing runs", () => {
    expect(codeActivity({ ...task, running: false }, "x")).toEqual([]);
  });
});
