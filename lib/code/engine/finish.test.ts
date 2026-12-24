import { describe, expect, it } from "vitest";
import { looksLikePlan } from "@/lib/agent-core/replies";
import { createFinishCheck, pastedLines, type FinishState } from "./finish";

const state = (over: Partial<FinishState> = {}): FinishState => ({ mode: "auto", changed: false, todos: [], canPropose: true, ...over });
const block = (n: number, lang = "js") => `\`\`\`${lang}\n${Array.from({ length: n }, (_, i) => `line${i}();`).join("\n")}\n\`\`\``;

describe("createFinishCheck", () => {
  it("lets an ordinary answer end the turn", () => {
    const check = createFinishCheck();
    expect(check("useMemo caches a value between renders.", state())).toBeNull();
    expect(check(`Like this:\n${block(4)}`, state())).toBeNull();
    expect(check(`Run this:\n${block(30, "bash")}`, state())).toBeNull();
  });

  it("asks for code pasted into the reply to be written, once", () => {
    const check = createFinishCheck();
    expect(check(block(20), state())).toContain("nothing in the project has changed");
    expect(check(block(20), state())).toBeNull();
    expect(createFinishCheck()(block(20), state({ changed: true }))).toBeNull();
  });

  it("holds the model to its checklist", () => {
    const todos = [
      { content: "Add the form", status: "completed" as const },
      { content: "Test it", status: "pending" as const },
    ];
    expect(createFinishCheck()("All set.", state({ changed: true, todos }))).toContain("- Test it");
  });

  it("only talks about plans in plan mode", () => {
    const plan = `## Steps\n1. Read the cart store and write a failing test for the total.\n2. Subtract a removed item once in the reducer, not twice.\n3. Run the tests and look at the cart page.\n\n${"More detail about each of these. ".repeat(5)}`;
    expect(looksLikePlan(plan)).toBe(true);
    expect(createFinishCheck()(plan, state({ mode: "plan" }))).toContain("exit_plan_mode");
    expect(createFinishCheck()(plan, state({ mode: "plan", canPropose: false }))).toBeNull();
    expect(createFinishCheck()("Which database do you use?", state({ mode: "plan" }))).toBeNull();
  });

  it("counts code, not output", () => {
    expect(pastedLines(`${block(3)}\n${block(9, "text")}`)).toBe(3);
  });
});
