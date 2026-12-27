import { describe, expect, it } from "vitest";
import type { LoopMessage, WireEvent } from "@/lib/agent-core/loop";
import { BUILTIN_ROLES } from "@/lib/engine/orchestrator";
import { createMemoryWorkspace, type Workspace } from "../workspace";
import { SeenFiles } from "../tools";
import { ShellManager } from "../tools/shells";
import { runCodeTurn, type CodeEvent, type CodeTurnOptions, type CodeTurnPorts } from "./turn";
import type { PermissionMode } from "./permissions";
import { buildRepoMap, buildSystemPrompt, expandMentions, findMentions, symbolsOf } from "./context";
import { netChanges, reviewOutcome, unifiedDiff } from "./review";

// A whole turn through the engine, with a scripted model and a fake shell.

type Round = WireEvent[] | ((messages: LoopMessage[], model: string) => WireEvent[]);

function scripted(rounds: Round[]) {
  const calls: { model: string; messages: LoopMessage[] }[] = [];
  let i = 0;
  const stream = (model: string, messages: LoopMessage[]) => {
    calls.push({ model, messages: JSON.parse(JSON.stringify(messages)) });
    const r = rounds[Math.min(i++, rounds.length - 1)];
    const events = typeof r === "function" ? r(messages, model) : r;
    return (async function* () {
      for (const e of events) yield e;
    })();
  };
  return { stream, calls };
}

const call = (id: string, name: string, args: unknown): WireEvent => ({
  type: "tool_call",
  id,
  name,
  arguments: JSON.stringify(args),
});
const say = (text: string): WireEvent[] => [{ type: "delta", text }, { type: "done", finishReason: "stop" }];

/** A memory workspace whose shell runs `npm test` by checking a file. */
function shellWorkspace(files: Record<string, string>, test: (ws: Workspace) => Promise<boolean>): Workspace {
  const ws = createMemoryWorkspace(files);
  ws.spawn = async (cmd, onChunk) => {
    const pass = cmd !== "npm test" || (await test(ws));
    if (cmd === "npm test") onChunk(pass ? "ok" : "AssertionError: expected 3, got 2\n    at test.js:4:1");
    return { exit: Promise.resolve(pass ? 0 : 1), kill() {} };
  };
  return ws;
}

const PKG = JSON.stringify({ scripts: { test: "node test.js" } });

function setup(
  ws: Workspace,
  rounds: Round[],
  over: Partial<CodeTurnOptions> & { initialMode?: PermissionMode } = {},
  portsOver: Partial<CodeTurnPorts> = {},
) {
  const { initialMode, ...rest } = over;
  const s = scripted(rounds);
  const events: CodeEvent[] = [];
  let mode: PermissionMode = initialMode ?? "auto";
  let n = 0;
  const ports: CodeTurnPorts = {
    stream: (model, messages) => s.stream(model, messages),
    ws,
    shells: new ShellManager(() => ws),
    seen: new SeenFiles(),
    memoryShown: new Set(),
    costOf: (_m, p = 0, c = 0) => (p + c) / 1_000_000,
    uid: () => `u${++n}`,
    ...portsOver,
  };
  const opts: CodeTurnOptions = {
    message: "make add() correct",
    history: [],
    system: "sys",
    projectName: "demo",
    modelId: "main-model",
    getMode: () => mode,
    setMode: (m) => (mode = m),
    policy: {},
    hooks: [],
    roles: BUILTIN_ROLES,
    verify: true,
    review: false,
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
    ...rest,
  };
  return { run: () => runCodeTurn(ports, opts), events, calls: s.calls, getMode: () => mode };
}

describe("runCodeTurn", () => {
  it("edits, runs the project's checks, and reports a verified change", async () => {
    const ws = shellWorkspace({ "package.json": PKG, "add.js": "export const add = (a, b) => a - b;\n" }, async (w) =>
      (await w.readFile("add.js")).includes("a + b"),
    );
    const t = setup(ws, [
      [call("c1", "read_file", { path: "add.js" }), { type: "done", finishReason: "tool_calls" }],
      [call("c2", "edit_file", { path: "add.js", old_string: "a - b", new_string: "a + b" }), { type: "done" }],
      say("Fixed add()."),
    ]);
    const r = await t.run();
    expect(r.ok).toBe(true);
    expect(r.report.files).toEqual([{ path: "add.js", kind: "modified" }]);
    expect(r.report.verification).toBe("passed");
    expect(r.report.verdicts[0]).toMatchObject({ command: "npm test", pass: true });
    expect(t.events.some((e) => e.type === "done")).toBe(true);
    // What goes back into history: the user turn, the tool rounds and the answer.
    expect(r.messages[0]).toEqual({ role: "user", content: "make add() correct" });
    expect(r.messages[r.messages.length - 1]).toEqual({ role: "assistant", content: "Fixed add()." });
  });

  it("feeds a failed check back, and the agent fixes it", async () => {
    const ws = shellWorkspace({ "package.json": PKG, "add.js": "export const add = (a, b) => a - b;\n" }, async (w) =>
      (await w.readFile("add.js")).includes("a + b"),
    );
    const t = setup(ws, [
      [call("c1", "read_file", { path: "add.js" }), { type: "done" }],
      [call("c2", "edit_file", { path: "add.js", old_string: "a - b", new_string: "a * b" }), { type: "done" }],
      say("Done."),
      (messages) => {
        // The failure reached the model, with the evidence.
        const last = messages[messages.length - 1];
        expect(String(last.content)).toContain("AssertionError");
        return [call("c3", "edit_file", { path: "add.js", old_string: "a * b", new_string: "a + b" }), { type: "done" }];
      },
      say("Fixed it properly."),
    ]);
    const r = await t.run();
    expect(r.report.fixAttempts).toBe(1);
    expect(r.report.verification).toBe("passed");
    expect(await ws.readFile("add.js")).toContain("a + b");
  });

  it("says unverified when the project has no checks", async () => {
    const ws = createMemoryWorkspace({});
    const t = setup(ws, [[call("c1", "write_file", { path: "a.js", content: "let a = 1;" }), { type: "done" }], say("Wrote it.")]);
    const r = await t.run();
    expect(r.report.verification).toBe("unverified");
  });

  it("does not run checks over a change to the notes", async () => {
    let ran = 0;
    const ws = shellWorkspace({ "package.json": PKG }, async () => (ran++, true));
    const t = setup(ws, [[call("c1", "write_file", { path: "NOTES.md", content: "hi" }), { type: "done" }], say("Wrote it.")]);
    const r = await t.run();
    expect(r.report.verification).toBe("skipped");
    expect(ran).toBe(0);
  });

  it("does not run a check again that the agent ran after its last change", async () => {
    let ran = 0;
    const ws = shellWorkspace({ "package.json": PKG }, async () => (ran++, true));
    const t = setup(ws, [
      [call("c1", "write_file", { path: "a.js", content: "let a = 1;" }), { type: "done" }],
      [call("c2", "bash", { command: "npm test" }), { type: "done" }],
      say("Done, tests pass."),
    ]);
    const r = await t.run();
    expect(r.report.verification).toBe("passed");
    expect(ran).toBe(1);
  });

  it("moves to another model when its own is down, and says so", async () => {
    const ws = createMemoryWorkspace({});
    const t = setup(
      ws,
      [
        (_m, model) => (model === "main-model" ? [{ type: "error", message: "gone", status: 410 } as WireEvent] : say("Answered.")),
        say("Answered."),
      ],
      {},
      { fallbackModels: () => ["second-model"] },
    );
    const r = await t.run();
    expect(r.ok).toBe(true);
    expect(r.report.modelId).toBe("second-model");
    expect(t.events.find((e) => e.type === "model")).toMatchObject({ from: "main-model", to: "second-model", text: expect.stringContaining("took over") });
  });

  it("always closes the row it opened, even when the model fails", async () => {
    const t = setup(createMemoryWorkspace({}), [[{ type: "error", message: "no", code: "unauthorized" } as WireEvent]]);
    const r = await t.run();
    expect(r.ok).toBe(false);
    expect(t.events.filter((e) => e.type === "assistant_start")).toHaveLength(1);
    expect(t.events.filter((e) => e.type === "assistant_done")).toHaveLength(1);
  });

  it("sends a model back once when it says it changed a file and did not", async () => {
    const ws = createMemoryWorkspace({ "a.js": "let a = 1;\n" });
    const t = setup(ws, [
      say("I've updated a.js to use const."),
      [call("c1", "read_file", { path: "a.js" }), { type: "done" }],
      [call("c2", "edit_file", { path: "a.js", old_string: "let", new_string: "const" }), { type: "done" }],
      say("Now a.js uses const."),
    ]);
    const r = await t.run();
    expect(await ws.readFile("a.js")).toBe("const a = 1;\n");
    expect(r.report.files).toEqual([{ path: "a.js", kind: "modified" }]);
  });

  it("remembers what it had done when it is stopped", async () => {
    const ws = createMemoryWorkspace({ "a.js": "let a = 1;\n" });
    const ctrl = new AbortController();
    const t = setup(
      ws,
      [
        [call("c1", "read_file", { path: "a.js" }), { type: "done" }],
        () => {
          ctrl.abort();
          return say("too late");
        },
      ],
      { signal: ctrl.signal },
    );
    const r = await t.run();
    expect(r.ok).toBe(false);
    expect(r.messages.some((m) => m.role === "tool" && String(m.content).includes("let a = 1;"))).toBe(true);
    // Every call in the record has its answer, or the next request is refused.
    const asked = r.messages.flatMap((m) => m.tool_calls?.map((c) => c.id) ?? []);
    const answered = r.messages.filter((m) => m.role === "tool").map((m) => m.tool_call_id);
    expect(answered).toEqual(asked);
    expect(r.messages[r.messages.length - 1].role).toBe("assistant");
  });

  it("puts a plan written as a message to the user", async () => {
    const plan = `# Plan\n\n1. Read the store and find where the total is computed, then write a failing test for it.\n2. Change the reducer so that a removed item is subtracted once, not twice.\n3. Run the whole test suite and check the cart page in the preview by hand.\n\nNothing else needs to change.`;
    let asked = "";
    const ws = createMemoryWorkspace({});
    const t = setup(
      ws,
      [say(plan), say(plan), [call("c1", "write_file", { path: "a.txt", content: "x" }), { type: "done" }], say("Done.")],
      { initialMode: "plan" },
      {
        approvePlan: async (p) => {
          asked = p;
          return { approved: true, mode: "auto" };
        },
      },
    );
    await t.run();
    expect(asked).toContain("1. Read the store");
    expect(await ws.readFile("a.txt")).toBe("x");
  });

  it("carries out the plan as the person left it, and ticks its steps by the files", async () => {
    const t = setup(
      createMemoryWorkspace({}),
      [
        [call("c1", "exit_plan_mode", { plan: "1. write a.txt\n2. look at it" }), { type: "done" }],
        (messages) => {
          expect(String(messages.at(-1)!.content)).toContain("This is the plan now:\n\n1. write b.txt\n2. look at it");
          return [call("c2", "write_file", { path: "b.txt", content: "x" }), { type: "done" }];
        },
        say("Done."),
      ],
      { initialMode: "plan" },
      { approvePlan: async () => ({ approved: true, mode: "auto", plan: "1. write b.txt\n2. look at it" }) },
    );
    await t.run();
    const lists = t.events.flatMap((e) => (e.type === "todos" ? [e.todos.map((x) => x.status)] : []));
    expect(lists).toEqual([["in_progress", "pending"], ["completed", "in_progress"], ["completed", "completed"]]);
    expect(t.calls).toHaveLength(3);
  });

  it("hears what is said while its work is being checked", async () => {
    let late: LoopMessage[] = [];
    const ws = shellWorkspace({ "package.json": PKG, "a.txt": "" }, async () => {
      late = [{ role: "user", content: "make it blue" }];
      return true;
    });
    let heard = "";
    const t = setup(
      ws,
      [
        [call("c1", "write_file", { path: "a.js", content: "x" }), { type: "done" }],
        say("Done."),
        (messages) => ((heard = String(messages.at(-1)!.content)), say("It is blue.")),
        say("It is blue."),
      ],
      { drainSteering: () => (heard ? [] : late.splice(0)) },
    );
    await t.run();
    expect(heard).toBe("make it blue");
  });

  it("stops one helper and goes on with the rest", async () => {
    const own = new AbortController();
    const t = setup(
      createMemoryWorkspace({}),
      [
        [call("c1", "task", { description: "Look", prompt: "Look around" }), { type: "done" }],
        () => (own.abort(), say("never read")),
        (messages) => {
          expect(String(messages.at(-1)!.content)).toContain("The person stopped this");
          return say("Without it, then.");
        },
      ],
      {},
      { startHelper: () => ({ signal: own.signal, stopped: () => true, update() {}, print() {}, end() {} }) },
    );
    expect((await t.run()).messages.at(-1)!.content).toBe("Without it, then.");
  });

  it("refuses edits in plan mode until the plan is approved, then carries on", async () => {
    const ws = createMemoryWorkspace({});
    let asked = "";
    const t = setup(
      ws,
      [
        [call("c1", "write_file", { path: "a.txt", content: "x" }), { type: "done" }],
        (messages) => {
          expect(String(messages[messages.length - 1].content)).toContain("plan mode");
          return [call("c2", "exit_plan_mode", { plan: "1. write a.txt" }), { type: "done" }];
        },
        [call("c3", "write_file", { path: "a.txt", content: "x" }), { type: "done" }],
        say("Done."),
      ],
      { initialMode: "plan" },
      { approvePlan: async (plan) => ((asked = plan), { approved: true, mode: "acceptEdits" }) },
    );
    const r = await t.run();
    expect(asked).toBe("1. write a.txt");
    expect(t.getMode()).toBe("acceptEdits");
    expect(await ws.readFile("a.txt")).toBe("x");
    expect(t.events).toContainEqual({ type: "mode", mode: "acceptEdits" });
    expect(r.report.files).toHaveLength(1);
  });

  it("asks before a command in ask mode, and a refusal reaches the model", async () => {
    const ws = createMemoryWorkspace({});
    const asked: string[] = [];
    const t = setup(
      ws,
      [
        [call("c1", "bash", { command: "rm -r src" }), { type: "done" }],
        (messages) => {
          expect(String(messages[messages.length - 1].content)).toContain("declined");
          return say("OK, I left it.");
        },
      ],
      { initialMode: "ask", verify: false },
      { requestApproval: async (name) => (asked.push(name), false) },
    );
    await t.run();
    expect(asked).toEqual(["bash"]);
  });

  it("runs read-only sub-agents and charges their spend to the turn", async () => {
    const ws = createMemoryWorkspace({ "a.js": "export function a() {}\n" });
    const t = setup(
      ws,
      [
        [
          call("t1", "task", { prompt: "map the exports", subagent_type: "explorer" }),
          call("t2", "task", { prompt: "find tests", subagent_type: "explorer" }),
          { type: "done" },
        ],
        // Both sub-agents answer at once.
        [{ type: "usage", promptTokens: 1000, completionTokens: 0 }, ...say("a.js exports a().")],
        [{ type: "usage", promptTokens: 1000, completionTokens: 0 }, ...say("No tests.")],
        say("Summary: one export, no tests."),
      ],
      { verify: false },
    );
    const r = await t.run();
    const results = t.events.filter((e) => e.type === "tool_done").map((e) => (e as { result: string }).result);
    expect(results.sort()).toEqual(["No tests.", "a.js exports a()."]);
    expect(r.report.tokens).toBeGreaterThanOrEqual(2000);
  });

  it("sends the real diff to a reviewer on its own model", async () => {
    const ws = createMemoryWorkspace({});
    let reviewerSaw = "";
    const t = setup(
      ws,
      [
        [call("c1", "write_file", { path: "a.js", content: "export const x = 1;\n" }), { type: "done" }],
        say("Added x."),
        (messages, model) => {
          expect(model).toBe("reviewer-model");
          reviewerSaw = String(messages[1].content);
          return say("Looks right.\nREVIEW: pass");
        },
      ],
      { review: true, verify: false, reviewerModelId: "reviewer-model" },
    );
    const r = await t.run();
    expect(reviewerSaw).toContain("+++ b/a.js");
    expect(reviewerSaw).toContain("+export const x = 1;");
    expect(r.report.review?.outcome).toBe("pass");
  });
});

describe("context", () => {
  it("finds the names a file defines", () => {
    expect(symbolsOf("a.ts", "export function foo() {}\nexport const bar = 1;\nclass Baz {}")).toEqual(["foo", "bar", "Baz"]);
    expect(symbolsOf("m.py", "def run():\n  pass\nclass Job:\n  pass")).toEqual(["run", "Job"]);
    expect(symbolsOf("m.go", "func (s *S) Serve() {}\ntype S struct{}")).toEqual(["Serve", "S"]);
  });

  it("fits the repo map to its budget, dropping symbols before paths", () => {
    const files = Array.from({ length: 30 }, (_, i) => ({ path: `src/deep/f${i}.ts`, content: "export function longName() {}" }));
    expect(buildRepoMap(files, 10_000)).toContain("longName");
    const tight = buildRepoMap(files, 600);
    expect(tight).not.toContain("longName");
    expect(tight).toContain("src/deep/f0.ts");
    expect(buildRepoMap(files, 100)).toContain("more files");
  });

  it("attaches @-mentioned files and directories", async () => {
    const paths = ["src/a.ts", "src/b.ts", "README.md"];
    expect(findMentions("look at @src/a.ts and @src, not foo@bar.com", paths)).toEqual(["src/a.ts", "src"]);
    const r = await expandMentions("fix @src/a.ts", paths, async () => "line one\nline two");
    expect(r.attached).toEqual(["src/a.ts"]);
    expect(r.content).toContain('<file path="src/a.ts" lines="2">');
    expect(r.content).toContain("   1\tline one");
  });

  it("puts the mode, notes and map in the system prompt", () => {
    const p = buildSystemPrompt({ projectName: "demo", runtime: "webcontainer", mode: "plan", notes: "Use pnpm.", repoMap: "a.ts" });
    expect(p).toContain("PLAN");
    expect(p).toContain("Use pnpm.");
    expect(p).toContain("# Repository map");
  });
});

describe("review helpers", () => {
  it("nets a file edited several times, and drops one that ended where it began", () => {
    const rec = (path: string, before: string | null, after: string | null, ts: number) => ({ id: `${ts}`, path, before, after, tool: "edit_file" as const, ts });
    expect(
      netChanges([rec("a", "1", "2", 1), rec("a", "2", "3", 2), rec("b", "x", "y", 3), rec("b", "y", "x", 4)]),
    ).toEqual([{ path: "a", before: "1", after: "3" }]);
  });

  it("renders a unified diff with hunk headers", () => {
    const d = unifiedDiff("f.js", "a\nb\nc\nd\ne\nf\ng\nh\ni\nj", "a\nb\nc\nd\nE\nf\ng\nh\ni\nj", 1);
    expect(d).toContain("--- a/f.js\n+++ b/f.js\n@@ -4,3 +4,3 @@\n d\n-e\n+E\n f");
    expect(unifiedDiff("n.js", null, "x")).toContain("--- /dev/null");
  });

  it("reads the reviewer's verdict", () => {
    expect(reviewOutcome("fine\nREVIEW: pass")).toBe("pass");
    expect(reviewOutcome("REVIEW: concerns")).toBe("concerns");
    expect(reviewOutcome("no verdict")).toBe("concerns");
  });
});
