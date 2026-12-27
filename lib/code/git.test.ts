import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commit, gitState, sinceCommit, type Git } from "./git";

const has = spawnSync("git", ["--version"]).status === 0;

describe.runIf(has)("a folder with git", { timeout: 30_000 }, () => {
  let top: string;
  let here: string;
  const run = (cwd: string, args: string[]) => {
    const r = spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", ...args], { cwd, encoding: "utf8" });
    return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
  };
  const git: Git = async (args) => run(here, args);
  const write = (p: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(top, p)), { recursive: true });
    fs.writeFileSync(path.join(top, p), text);
  };
  const read = async (p: string) => fs.readFileSync(path.join(here, p), "utf8");

  beforeAll(() => {
    top = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-git-"));
    // The open folder is one inside the repository, as it often is.
    here = path.join(top, "web app");
    write("web app/a.txt", "one\ntwo\n");
    write("web app/gone.txt", "bye\n");
    write("web app/same.txt", "same\n");
    write("other/b.txt", "b\n");
    run(top, ["init", "-q", "-b", "work"]);
    run(top, ["add", "."]);
    run(top, ["commit", "-qm", "start"]);
    write("web app/a.txt", "one\r\n2\r\n");
    write("web app/sub/new file.ts", "new\n");
    write("other/b.txt", "changed\n");
    fs.rmSync(path.join(here, "gone.txt"));
  });
  afterAll(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));

  it("knows what has changed in that folder since the last commit", async () => {
    const state = await gitState(git);
    expect(state).toMatchObject({ branch: "work", remote: false });
    expect(state?.github).toBeUndefined();
    expect(Object.fromEntries(state!.files.map((f) => [f.path, f.kind]))).toEqual({ "a.txt": "modified", "gone.txt": "deleted", "sub/new file.ts": "added" });
    expect(await sinceCommit(git, read)).toEqual([
      // Another kind of line end is no change of its own.
      { path: "a.txt", before: "one\r\ntwo\r\n", after: "one\r\n2\r\n" },
      { path: "gone.txt", before: "bye\n", after: null },
      { path: "sub/new file.ts", before: null, after: "new\n" },
    ]);
  });

  it("commits the files that were chosen and leaves the others", async () => {
    expect(await commit(git, ["gone.txt", "sub/new file.ts"], "Tidy up")).toMatch(/^[0-9a-f]{6,}$/);
    expect((await gitState(git))?.files.map((f) => f.path)).toEqual(["a.txt"]);
    await expect(commit(git, ["not there.txt"], "x")).rejects.toThrow(/did not match/);
  });

  it("says when there is no repository", async () => {
    const alone = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-none-"));
    expect(await gitState(async (args) => run(alone, args))).toBeNull();
    fs.rmSync(alone, { recursive: true, force: true });
  });
});
