import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRunner, type Runner } from "../../../runner/atlas-runner.mjs";

// Each command starts a process, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// The runner is the one piece of Atlas that touches the user's own disk and
// shell, so its refusals are tested against a real server on a real folder.

const ORIGIN = "http://localhost:3001";
let tmp: string;
let outside: string;
let runner: Runner;
let readOnly: Runner;
let noExec: Runner;

interface Reply {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

function call(
  r: Runner,
  method: string,
  route: string,
  opts: { body?: unknown; token?: string | null; origin?: string | null; host?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  const headers: Record<string, string> = {
    host: opts.host ?? `127.0.0.1:${r.port}`,
    ...(opts.token === null ? {} : { authorization: `Bearer ${opts.token ?? r.token}` }),
    ...(opts.origin === null || opts.origin === undefined ? {} : { origin: opts.origin }),
    ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
    ...opts.headers,
  };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: r.port, method, path: route, headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("error", reject);
    if (opts.body !== undefined) req.write(JSON.stringify(opts.body));
    req.end();
  });
}

const post = (r: Runner, route: string, body: unknown, extra: Parameters<typeof call>[3] = {}) =>
  call(r, "POST", route, { ...extra, body });

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-runner-"));
  outside = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-outside-"));
  await fs.writeFile(path.join(outside, "secret.txt"), "do not read");
  await fs.mkdir(path.join(tmp, "src"));
  await fs.writeFile(path.join(tmp, "src", "a.js"), "export const alpha = 1;\n");
  await fs.writeFile(path.join(tmp, "README.md"), "# Demo\n");
  await fs.mkdir(path.join(tmp, "node_modules", "x"), { recursive: true });
  await fs.writeFile(path.join(tmp, "node_modules", "x", "i.js"), "dep");
  // A symlink inside the folder that points outside it. Windows needs a
  // junction for directories without special rights.
  try {
    await fs.symlink(outside, path.join(tmp, "escape"), process.platform === "win32" ? "junction" : "dir");
  } catch {
    /* symlinks unavailable: the test that needs one checks */
  }
  runner = await createRunner({ root: tmp, port: 0, origins: [ORIGIN] });
  readOnly = await createRunner({ root: tmp, port: 0, origins: [ORIGIN], readOnly: true });
  noExec = await createRunner({ root: tmp, port: 0, origins: [ORIGIN], noExec: true });
});

afterAll(async () => {
  await Promise.all([runner?.close(), readOnly?.close(), noExec?.close()]);
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  await fs.rm(outside, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("who may talk to it", () => {
  it("binds this computer only", () => {
    expect(runner.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("refuses a missing or wrong token", async () => {
    expect((await call(runner, "GET", "/v1/info", { token: null })).status).toBe(401);
    expect((await call(runner, "GET", "/v1/info", { token: "nope" })).status).toBe(401);
    expect((await call(runner, "GET", "/v1/info")).status).toBe(200);
  });

  it("refuses an origin it was not told about, and answers Atlas's preflight", async () => {
    expect((await call(runner, "GET", "/v1/info", { origin: "https://evil.example" })).status).toBe(403);
    const pre = await call(runner, "OPTIONS", "/v1/read", {
      origin: ORIGIN,
      token: null,
      headers: { "access-control-request-private-network": "true", "access-control-request-method": "POST" },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(pre.headers["access-control-allow-private-network"]).toBe("true");
  });

  it("refuses a Host header that is not this computer (DNS rebinding)", async () => {
    expect((await call(runner, "GET", "/v1/info", { host: `evil.example:${runner.port}` })).status).toBe(403);
  });
});

describe("paths stay inside the folder", () => {
  it("reads and lists inside, skipping dependencies", async () => {
    const read = await post(runner, "/v1/read", { path: "src/a.js" });
    expect(JSON.parse(read.body)).toEqual({ content: "export const alpha = 1;\n" });
    const list = JSON.parse((await post(runner, "/v1/list", {})).body).files.map((f: { path: string }) => f.path);
    expect(list).toEqual(["README.md", "src/a.js"]);
  });

  it("refuses .., absolute paths and drive letters", async () => {
    for (const p of ["../x", "src/../../x", "/etc/passwd", "C:/Windows/win.ini", outside]) {
      const r = await post(runner, "/v1/read", { path: p });
      expect(r.status, p).toBe(403);
    }
  });

  it("refuses a symlink that leads out, for reading and for writing through it", async () => {
    const exists = await fs.lstat(path.join(tmp, "escape")).then(() => true, () => false);
    if (!exists) return;
    expect((await post(runner, "/v1/read", { path: "escape/secret.txt" })).status).toBe(403);
    expect((await post(runner, "/v1/write", { path: "escape/new.txt", content: "x" })).status).toBe(403);
    expect(await fs.readdir(outside)).toEqual(["secret.txt"]);
  });

  it("never writes .git internals", async () => {
    expect((await post(runner, "/v1/write", { path: ".git/hooks/pre-commit", content: "x" })).status).toBe(403);
  });

  it("writes, reads back binary, and deletes", async () => {
    expect((await post(runner, "/v1/write", { path: "new/dir/b.txt", content: "hi" })).status).toBe(200);
    expect(await fs.readFile(path.join(tmp, "new", "dir", "b.txt"), "utf8")).toBe("hi");
    await post(runner, "/v1/write", { path: "img.bin", base64: Buffer.from([0, 1, 2]).toString("base64") });
    expect(JSON.parse((await post(runner, "/v1/read", { path: "img.bin" })).body)).toEqual({ binary: true, base64: "AAEC" });
    expect((await post(runner, "/v1/delete", { path: "img.bin" })).status).toBe(200);
    expect((await post(runner, "/v1/delete", { path: "new" })).status).toBe(400);
  });
});

describe("modes", () => {
  it("--read-only refuses writes, deletes, commands and git changes", async () => {
    expect((await post(readOnly, "/v1/write", { path: "x.txt", content: "x" })).status).toBe(403);
    expect((await post(readOnly, "/v1/delete", { path: "README.md" })).status).toBe(403);
    expect((await post(readOnly, "/v1/exec", { command: "echo hi" })).status).toBe(403);
    expect((await post(readOnly, "/v1/read", { path: "README.md" })).status).toBe(200);
  });

  it("--no-exec keeps files but refuses commands", async () => {
    expect((await post(noExec, "/v1/exec", { command: "echo hi" })).status).toBe(403);
    expect((await post(noExec, "/v1/write", { path: "ok.txt", content: "x" })).status).toBe(200);
  });
});

describe("commands, search and git", () => {
  it("streams a command's output and exit code", async () => {
    const r = await post(runner, "/v1/exec", { command: "node -e \"console.log('out'); process.exit(3)\"" });
    const lines = r.body.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.filter((l) => l.t === "o").map((l) => l.d).join("")).toContain("out");
    expect(lines[lines.length - 1]).toEqual({ t: "x", code: 3, timedOut: false });
  });

  it("stops a command at its timeout", async () => {
    const r = await post(runner, "/v1/exec", { command: "node -e \"setTimeout(()=>{}, 60000)\"", timeoutMs: 1000 });
    const last = JSON.parse(r.body.trim().split("\n").pop()!);
    expect(last.timedOut).toBe(true);
  }, 20_000);

  it("searches file contents", async () => {
    const r = JSON.parse((await post(runner, "/v1/grep", { pattern: "alpha" })).body);
    expect(r.matches).toEqual([{ path: "src/a.js", line: 1, text: "export const alpha = 1;" }]);
    expect((await post(runner, "/v1/grep", { pattern: "(" })).status).toBe(400);
  });

  it("allows listed git subcommands only, without options that redirect git", async () => {
    expect((await post(runner, "/v1/git", { args: ["config", "user.name", "x"] })).status).toBe(403);
    expect((await post(runner, "/v1/git", { args: ["-c", "core.pager=sh", "log"] })).status).toBe(403);
    expect((await post(runner, "/v1/git", { args: ["log", "--exec-path=/tmp"] })).status).toBe(403);
    expect((await post(runner, "/v1/git", { args: ["remote", "add", "x", "y"] })).status).toBe(403);
    expect((await post(readOnly, "/v1/git", { args: ["commit", "-m", "x"] })).status).toBe(403);
    const status = await post(runner, "/v1/git", { args: ["status"] });
    // Not a repository here, but git itself ran and answered.
    expect([200, 501]).toContain(status.status);
  });
});
