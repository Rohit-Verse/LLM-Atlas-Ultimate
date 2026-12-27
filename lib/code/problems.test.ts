import { describe, expect, it } from "vitest";
import { parseProblems, problemsFromVerdicts } from "./problems";
import { TerminalBus } from "@/lib/terminal/bus";

describe("parseProblems", () => {
  it("reads TypeScript errors in both formats", () => {
    const out = [
      "src/a.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/b.ts:3:1 - error TS2304: Cannot find name 'x'.",
    ].join("\n");
    expect(parseProblems(out, "npx tsc")).toEqual([
      { file: "src/a.ts", line: 12, column: 5, message: "TS2322: Type 'string' is not assignable to type 'number'.", source: "npx tsc" },
      { file: "src/b.ts", line: 3, column: 1, message: "TS2304: Cannot find name 'x'.", source: "npx tsc" },
    ]);
  });

  it("reads ESLint's grouped output", () => {
    const out = "\n/home/project/src/app.js\n  4:7  error  'x' is assigned a value but never used  no-unused-vars\n\n✖ 1 problem";
    expect(parseProblems(out, "npm run lint")).toEqual([
      { file: "src/app.js", line: 4, column: 7, message: "'x' is assigned a value but never used", source: "npm run lint" },
    ]);
  });

  it("points a failed test at its workspace frame, and skips dependencies", () => {
    const out = "AssertionError [ERR_ASSERTION]: 2 == 3\n    at file:///home/project/test.js:4:8\n    at node_modules/x/index.js:1:1";
    const p = parseProblems(out, "npm test", ["test.js", "lib/stats.js"]);
    expect(p).toEqual([{ file: "test.js", line: 4, column: 8, message: "AssertionError [ERR_ASSERTION]: 2 == 3", source: "npm test" }]);
  });

  it("only reads failed verdicts", () => {
    const v = (pass: boolean) => ({ check: "unit" as const, command: "npm test", pass, evidence: "a.ts(1,1): error TS1: x", durationMs: 1, ts: 1 });
    expect(problemsFromVerdicts([v(true)])).toEqual([]);
    expect(problemsFromVerdicts([v(false)])).toHaveLength(1);
  });
});

describe("TerminalBus", () => {
  it("replays scrollback, colours agent commands, and clears", () => {
    const bus = new TerminalBus();
    const seen: string[] = [];
    bus.writeAgent("$ npm test\nok\n");
    bus.subscribe((d) => seen.push(d));
    bus.write("live");
    expect(bus.scrollback()).toContain("\x1b[38;5;208m$ npm test\x1b[0m\r\n");
    expect(bus.scrollback()).toContain("\r\nok\r\n");
    expect(seen).toEqual(["live"]);
    bus.writeAgent("[server ready on port 3000]\n");
    expect(bus.scrollback()).toContain("\x1b[2m[server ready on port 3000]\x1b[0m");
    bus.clear();
    expect(bus.scrollback()).toBe("");
  });
});

describe("colour codes", () => {
  it("are stripped before matching", () => {
    const esc = String.fromCharCode(27);
    const out = `${esc}[31msrc/a.ts(2,3): error TS1: bad${esc}[0m`;
    expect(parseProblems(out, "tsc")[0]).toMatchObject({ file: "src/a.ts", line: 2, message: "TS1: bad" });
  });
});
