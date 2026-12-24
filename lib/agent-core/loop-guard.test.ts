import { describe, expect, it } from "vitest";
import { createLoopGuard, repeatedCycle, stableArgs, STUCK } from "./loop-guard";

const call = (name: string, args: unknown) => ({ name, arguments: JSON.stringify(args) });
const same = { content: "same answer" };

describe("createLoopGuard", () => {
  it("warns at the third identical answer, refuses the sixth call, then stops the run", () => {
    const g = createLoopGuard();
    const c = call("read_file", { path: "a", limit: 1 });
    const reordered = call("read_file", { limit: 1, path: "a" });
    expect(g.before(c)).toBeNull();
    expect(g.after(c, same, false)).toBeNull();
    expect(g.after(reordered, same, false)).toBeNull();
    expect(g.after(c, same, false)).toContain("3 times");
    g.after(c, same, false);
    g.after(c, same, false);
    expect(g.repeats(c)).toBe(true);
    expect(g.repeats(call("read_file", { path: "b" }))).toBe(false);
    expect(g.before(c)).toContain("Not run");
    expect(g.verdict()).toBeNull();
    g.before(c);
    g.before(c);
    expect(g.verdict()).toBe(STUCK);
  });

  it("does not count a repeat whose answer changed", () => {
    const g = createLoopGuard();
    const c = call("bash", { command: "npm test" });
    for (let i = 0; i < 8; i++) expect(g.after(c, { content: `run ${"x".repeat(i)}` }, false)).toBeNull();
  });

  it("forgets everything once the project changes, so re-running a check is never a loop", () => {
    const g = createLoopGuard();
    const test = call("bash", { command: "npm test" });
    for (let i = 0; i < 12; i++) {
      expect(g.after(test, { content: "1 failed", isError: true }, false)).toBeNull();
      g.after(call("edit_file", { path: "a", n: i }), { content: "Edited" }, true);
    }
    expect(g.before(test)).toBeNull();
  });

  it("treats a different duration as the same answer", () => {
    const g = createLoopGuard();
    const c = call("bash", { command: "npm test" });
    g.after(c, { content: "1 failed in 210 ms" }, false);
    g.after(c, { content: "1 failed in 195 ms" }, false);
    expect(g.after(c, { content: "1 failed in 1.2 s" }, false)).toContain("3 times");
  });

  it("notices one tool failing the same way with different arguments", () => {
    const g = createLoopGuard();
    const fail = { content: "Read it first", isError: true };
    g.after(call("edit_file", { n: 1 }), fail, false);
    g.after(call("edit_file", { n: 2 }), fail, false);
    expect(g.after(call("edit_file", { n: 3 }), fail, false)).toContain("failed the same way 3 times");
  });

  it("notices two calls taking turns", () => {
    const g = createLoopGuard({ warnAt: 9, refuseAt: 5 });
    const a = call("read_file", { path: "a" });
    const b = call("read_file", { path: "b" });
    let note: string | null = null;
    for (let i = 0; i < 3; i++) {
      g.after(a, { content: "A" }, false);
      note = g.after(b, { content: "B" }, false);
    }
    expect(note).toContain("repeated the same 2 calls 3 times");
    for (let i = 0; i < 2; i++) {
      g.after(a, { content: "A" }, false);
      g.after(b, { content: "B" }, false);
    }
    expect(g.verdict()).toBe(STUCK);
  });

  it("takes a lookup as answered the first time, unless it failed or its answer is gone", () => {
    const make = () => createLoopGuard({ warnAt: 2, refuseAt: 2, once: (n) => n === "web_search" });
    const c = call("web_search", { q: "a" });
    const g = make();
    expect(g.after(c, same, false)).toBeNull();
    expect(g.before(c)).toContain("already given you its answer");
    expect(g.repeats(call("web_search", { q: "b" }))).toBe(false);

    const failed = make();
    failed.after(c, { content: "The network is down", isError: true }, false);
    expect(failed.repeats(c)).toBe(false);

    const cut = make();
    cut.after(c, same, false);
    cut.trimmed();
    expect(cut.repeats(c)).toBe(false);
  });

  it("gives polling more room", () => {
    const g = createLoopGuard({ isPolling: (n) => n === "bash_output" });
    const c = call("bash_output", { shell_id: "bg-1" });
    for (let i = 0; i < 11; i++) expect(g.after(c, { content: "(no new output)" }, false)).toBeNull();
    expect(g.before(c)).toBeNull();
  });
});

describe("helpers", () => {
  it("orders keys at every depth", () => {
    expect(stableArgs('{"b":{"d":1,"c":2},"a":0}')).toBe('{"a":0,"b":{"c":2,"d":1}}');
    expect(stableArgs("not json")).toBe("not json");
  });
  it("finds the shortest repeated pattern", () => {
    expect(repeatedCycle(["x", "a", "b", "a", "b", "a", "b"])).toEqual({ length: 2, times: 3 });
    expect(repeatedCycle(["a", "a", "a", "a", "a", "a"])).toBeNull();
    expect(repeatedCycle(["a", "b", "a", "b"])).toBeNull();
  });
});
