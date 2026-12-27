import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRunner, type Runner } from "../../../runner/atlas-runner.mjs";
import { isLocalRunnerUrl } from "@/lib/computer/runner";
import { connectLocalWorkspace, lineShell, resolveCd, type LocalWorkspace } from "./local-runner";
import { runCodeTool, SeenFiles, type CodeToolContext } from "../tools";
import { ShellManager } from "../tools/shells";
import { bashRuleMatches, commandRule, decide } from "../engine/permissions";
import { capturePartialCheckpoint, planPartialRestore } from "../project/checkpoint";

// The browser half of the local runner, against a real runner on a real folder.
// It starts real programs, which on a busy machine take longer than the usual limit.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 30_000 });

let tmp: string;
let runner: Runner;
let ws: LocalWorkspace;
const hasGit = spawnSync("git", ["--version"]).status === 0;

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-local-"));
  await fs.writeFile(path.join(tmp, "a.js"), "export const add = (a, b) => a - b;\n");
  await fs.writeFile(path.join(tmp, "package.json"), JSON.stringify({ scripts: { test: "node -e \"process.exit(0)\"" } }));
  if (hasGit) {
    spawnSync("git", ["init", "-q"], { cwd: tmp });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "."], { cwd: tmp });
    spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"], { cwd: tmp });
  }
  runner = await createRunner({ root: tmp, port: 0 });
  ws = await connectLocalWorkspace({ url: runner.url, token: runner.token });
});

afterAll(async () => {
  ws?.leave();
  await runner?.close();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const ctx = (): CodeToolContext => ({ ws, shells: new ShellManager(() => ws), seen: new SeenFiles(), memoryShown: new Set() });
const run = (c: CodeToolContext, name: string, args: unknown) => runCodeTool(name, JSON.stringify(args), c);

describe("the local workspace", () => {
  it("only sends a token to this computer", () => {
    expect(isLocalRunnerUrl("http://127.0.0.1:4377")).toBe(true);
    expect(isLocalRunnerUrl("http://localhost:4377")).toBe(true);
    expect(isLocalRunnerUrl("https://example.com:4377")).toBe(false);
    expect(isLocalRunnerUrl("http://192.168.1.5:4377")).toBe(false);
  });

  it("knows its folder", () => {
    expect(ws.kind).toBe("local");
    expect(ws.info.root.toLowerCase()).toBe(runner.root.toLowerCase());
  });

  it("edits a real file with the ordinary tools", async () => {
    const c = ctx();
    await run(c, "read_file", { path: "a.js" });
    const r = await run(c, "edit_file", { path: "a.js", old_string: "a - b", new_string: "a + b" });
    expect(r.isError).toBeFalsy();
    expect(await fs.readFile(path.join(tmp, "a.js"), "utf8")).toContain("a + b");
  });

  it("searches on the runner", async () => {
    const r = await run(ctx(), "grep", { pattern: "add", output_mode: "content" });
    expect(r.result).toBe("a.js:1: export const add = (a, b) => a + b;");
  });

  it("runs commands with streamed output", async () => {
    const chunks: string[] = [];
    const r = await ws.exec('node -e "console.log(41+1)"', (d) => chunks.push(d));
    expect(r.code).toBe(0);
    expect(chunks.join("")).toContain("42");
  });

  it.runIf(hasGit)("runs git through the tool", async () => {
    const r = await run(ctx(), "git", { args: ["status", "--short"] });
    expect(r.result).toContain("a.js");
    const refused = await run(ctx(), "git", { args: ["config", "user.name"] });
    expect(refused.isError).toBe(true);
  });

  it("runs a line in the line-mode terminal, and keeps cd inside the folder", async () => {
    let out = "";
    const sh = lineShell(ws, ws.info, (d) => (out += d));
    sh.write('node -e "console.log(7*6)"\r');
    // Real programs: wait for the output, not for a clock a busy machine can miss.
    await vi.waitFor(() => expect(out).toContain("42"), { timeout: 15_000, interval: 50 });
    // Typed ahead: cd, then a command, in one burst. They run in order, and
    // the command runs in the new folder.
    await fs.mkdir(path.join(tmp, "sub"), { recursive: true });
    await fs.writeFile(path.join(tmp, "sub", "here.txt"), "x");
    out = "";
    sh.write('cd sub\rnode -e "console.log(require(\'fs\').readdirSync(\'.\').join(\',\'))"\r');
    await vi.waitFor(() => expect(out).toContain("here.txt"), { timeout: 15_000, interval: 50 });
    expect(out).toContain("/sub");
    expect(resolveCd("src", "..")).toBe("");
    expect(resolveCd("", "..")).toBeNull();
    expect(resolveCd("a/b", "../c")).toBe("a/c");
    sh.kill();
  }, 40_000);
});

describe("permissions on a real machine", () => {
  it("command rules cover a family of commands, and a deny wins", () => {
    expect(commandRule("npm test -- --watch=false")).toBe("bash(npm test:*)");
    expect(commandRule("ls -la")).toBe("bash(ls:*)");
    expect(bashRuleMatches("bash(npm test:*)", "npm test -- x")).toBe(true);
    expect(bashRuleMatches("bash(npm test:*)", "npm testing")).toBe(false);
    expect(bashRuleMatches("bash(git status)", "git status")).toBe(true);
    const policy = { "bash(npm test:*)": "allow" as const, "bash(npm test -- --update:*)": "deny" as const };
    const args = (command: string) => JSON.stringify({ command });
    expect(decide("ask", "bash", policy, { args: args("npm test") })).toBe("allow");
    expect(decide("ask", "bash", policy, { args: args("npm test -- --update") })).toBe("deny");
    expect(decide("ask", "bash", policy, { args: args("rm -rf build") })).toBe("ask");
  });

  it("reading git is free, changing it follows the mode, and a push always asks", () => {
    const git = (...a: string[]) => JSON.stringify({ args: a });
    expect(decide("ask", "git", {}, { args: git("status") })).toBe("allow");
    expect(decide("ask", "git", {}, { args: git("commit", "-m", "x") })).toBe("ask");
    expect(decide("auto", "git", {}, { args: git("commit", "-m", "x") })).toBe("allow");
    expect(decide("auto", "git", { git: "allow" }, { args: git("push") })).toBe("ask");
    expect(decide("plan", "git", {}, { args: git("log") })).toBe("allow");
    expect(decide("plan", "git", {}, { args: git("commit") })).toBe("plan");
  });
});

describe("rewinding a local folder", () => {
  it("undoes several turns' edits back to the target", () => {
    const t1 = capturePartialCheckpoint({
      id: "t1", projectId: "p", sessionId: null, turnId: "u1", label: "1", historyLength: 0, ts: 1,
      changes: [{ path: "a.js", before: "v0" }, { path: "new.js", before: null }],
    })!;
    const t2 = capturePartialCheckpoint({
      id: "t2", projectId: "p", sessionId: null, turnId: "u2", label: "2", historyLength: 2, ts: 2,
      changes: [{ path: "a.js", before: "v1" }, { path: "new.js", before: "made in t1" }, { path: "b.js", before: null }],
    })!;
    // Back to before turn 1: a.js as it first was, both new files gone.
    const back1 = planPartialRestore([t2, t1], t1);
    expect(back1.write).toEqual({ "a.js": "v0" });
    expect(back1.remove.sort()).toEqual(["b.js", "new.js"]);
    // Back to before turn 2 only.
    expect(planPartialRestore([t2, t1], t2)).toEqual({ write: { "a.js": "v1", "new.js": "made in t1" }, remove: ["b.js"], untouched: [] });
  });
});
