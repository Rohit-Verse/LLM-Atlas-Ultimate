import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRunner, type Runner } from "../../../runner/atlas-runner.mjs";
import { portsIn } from "../../../runner/programs.mjs";
import { callRunner, lineOf, type RunnerLine } from "@/lib/computer/runner";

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
    expect((await post(readOnly, "/v1/start", { client: "c", id: "1", kind: "command", command: "echo hi" })).status).toBe(403);
    expect((await post(readOnly, "/v1/read", { path: "README.md" })).status).toBe(200);
  });

  it("--no-exec keeps files but refuses commands", async () => {
    expect((await post(noExec, "/v1/start", { client: "c", id: "1", kind: "command", command: "echo hi" })).status).toBe(403);
    expect((await post(noExec, "/v1/start", { client: "c", id: "2", kind: "terminal" })).status).toBe(403);
    expect((await post(noExec, "/v1/chrome", { op: "open", url: "https://example.com" })).status).toBe(403);
    expect(JSON.parse((await call(noExec, "GET", "/v1/info")).body)).toMatchObject({ terminal: false, chrome: false });
    expect((await post(noExec, "/v1/write", { path: "ok.txt", content: "x" })).status).toBe(200);
  });
});

const line = (): RunnerLine => lineOf(runner);

describe("terminals and servers", () => {
  it("opens a real terminal, which can be written into and resized", async (t) => {
    if (!JSON.parse((await call(runner, "GET", "/v1/info")).body).terminal) return t.skip();
    let out = "";
    const p = await line().start({ kind: "terminal", cols: 90, rows: 20 }, (d) => (out += d));
    p.resize(100, 30);
    p.write(`node -e "console.log(process.stdout.isTTY + ' ' + process.stdout.columns)"\r`);
    await vi.waitFor(() => expect(out).toMatch(/true 100/), { timeout: 20_000 });
    p.write("exit\r");
    expect(await p.exit).toHaveProperty("code");
  }, 40_000);

  it("finds the ports a program names", () => {
    expect(portsIn("  \x1b[32mLocal\x1b[0m:   http://localhost:\x1b[1m5173\x1b[22m/")).toEqual([5173]);
    expect(portsIn("Example app listening on port 3000")).toEqual([3000]);
    expect(portsIn("Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...")).toEqual([8000]);
    expect(portsIn("compiled in 1234 ms, 5678 modules")).toEqual([]);
  });

  it("shows a server of this computer: found when it starts, passed on with Atlas's script, and gone when it ends", async () => {
    await fs.writeFile(
      path.join(tmp, "serve.js"),
      `const http=require('http');const s=http.createServer((q,r)=>{
        if(q.url==='/away')return r.writeHead(302,{location:'http://localhost:'+s.address().port+'/there'}).end();
        if(q.url==='/data')return r.end(JSON.stringify({host:q.headers.host,origin:q.headers.origin}));
        r.setHeader('content-type','text/html; charset=utf-8');r.setHeader('x-frame-options','DENY');
        r.setHeader('content-security-policy',"default-src 'self'; script-src 'nonce-abc'; frame-ancestors 'none'");
        r.write('<!doctype html><html><head><title>Grüße ₹</title>');setTimeout(()=>r.end('</head><body>Hi</body></html>'),30)});
      s.on('upgrade',(q,c)=>{c.write('HTTP/1.1 101 Switching Protocols\\r\\nupgrade: x\\r\\nconnection: upgrade\\r\\n\\r\\n');c.on('data',d=>c.write('echo '+d))});
      s.listen(0,'127.0.0.1',()=>console.log('  Local: http://localhost:'+s.address().port+'/'))`,
    );
    const seen: [number, boolean][] = [];
    const off = line().onPort((port, open) => seen.push([port, open]));
    const p = await line().start({ kind: "command", command: "node serve.js", timeoutMs: 0 }, () => {});
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: 15_000 });
    const [port, open] = seen[0];
    expect(open).toBe(true);
    const { url } = await callRunner<{ url: string }>(runner, "/v1/preview", { port, script: "window.x=1" });
    expect(await callRunner(runner, "/v1/preview", { port, script: "window.x=2" })).toMatchObject({ url });
    const page = await fetch(url);
    expect(await page.text()).toBe('<!doctype html><html><head><script src="/__atlas/page.js" nonce="abc"></script><title>Grüße ₹</title></head><body>Hi</body></html>');
    expect(page.headers.get("x-frame-options")).toBeNull();
    expect(page.headers.get("content-security-policy")).toBe("default-src 'self'; script-src 'nonce-abc' 'self'");
    expect(page.headers.get("cross-origin-embedder-policy")).toBe("credentialless");
    expect(await (await fetch(`${url}__atlas/page.js`)).text()).toBe("window.x=2");
    expect((await fetch(`${url}away`, { redirect: "manual" })).headers.get("location")).toBe(`${url}there`);
    // The server sees itself called by its own name, or it would refuse what it is sent.
    expect(await (await fetch(`${url}data`, { method: "POST", headers: { origin: url.slice(0, -1) } })).json()).toEqual({ host: `localhost:${port}`, origin: `http://localhost:${port}` });
    // A page that calls this computer by another name gets nothing.
    const status = await new Promise((ok) => http.get({ host: "127.0.0.1", port: new URL(url).port, headers: { host: "evil.example" } }, (r) => ok(r.statusCode)));
    expect(status).toBe(403);
    // What it uses to tell its page about changes goes through too.
    const echoed = await new Promise<string>((ok) => {
      const q = http.request({ host: "127.0.0.1", port: new URL(url).port, headers: { host: new URL(url).host, connection: "Upgrade", upgrade: "x" } });
      q.on("upgrade", (_r, sock) => {
        sock.on("data", (d) => (ok(String(d)), sock.destroy()));
        sock.write("ping");
      });
      q.end();
    });
    expect(echoed).toBe("echo ping");
    p.kill();
    await vi.waitFor(() => expect(seen.at(-1)).toEqual([port, false]), { timeout: 15_000 });
    off();
  }, 60_000);

  it("gives pages Atlas sends an address, and the folder's pictures, but nothing that is hidden in it", async () => {
    await fs.writeFile(path.join(tmp, "logo.svg"), "<svg/>");
    await fs.writeFile(path.join(tmp, ".env"), "SECRET=1");
    const { url } = await callRunner<{ url: string }>(runner, "/v1/site", { id: "a", folder: true, files: { "index.html": "<h1>Hi</h1>", "about.html": "About" } });
    expect(await (await fetch(url)).text()).toBe("<h1>Hi</h1>");
    expect(await (await fetch(`${url}about`)).text()).toBe("About");
    expect((await fetch(`${url}logo.svg`)).headers.get("content-type")).toContain("svg");
    expect((await fetch(`${url}.env`)).status).toBe(404);
    expect((await fetch(`${url}..%2f..%2fsecret.txt`)).status).toBe(404);
    const alone = await callRunner<{ url: string }>(runner, "/v1/site", { id: "b", files: { "index.html": "x" } });
    expect((await fetch(`${alone.url}logo.svg`)).status).toBe(404);
  });
});

describe("commands, search and git", () => {
  it("streams a command's output and exit code", async () => {
    let out = "";
    const p = await line().start({ kind: "command", command: "node -e \"console.log('out ₹'); process.exit(3)\"" }, (d) => (out += d));
    expect(await p.exit).toEqual({ code: 3, timedOut: false });
    expect(out).toContain("out ₹");
  });

  it("stops a command at its timeout", async () => {
    const p = await line().start({ kind: "command", command: "node -e \"setTimeout(()=>{}, 60000)\"", timeoutMs: 1000 }, () => {});
    expect((await p.exit).timedOut).toBe(true);
  }, 20_000);

  it("ends what a page started when that page goes", async () => {
    const mine = lineOf({ url: runner.url.replace("127.0.0.1", "localhost"), token: runner.token });
    const p = await mine.start({ kind: "command", command: "node -e \"setInterval(()=>{}, 1000)\"", timeoutMs: 0 }, () => {});
    mine.close();
    expect((await p.exit).code).toBe(143);
  });

  it("runs more at once than a browser would open connections for", async () => {
    const all = await Promise.all(Array.from({ length: 9 }, (_, i) => line().start({ kind: "command", command: `node -e "setTimeout(()=>process.exit(${i}),1500)"` }, () => {})));
    expect(await Promise.all(all.map((p) => p.exit.then((x) => x.code)))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  }, 40_000);

  it("refuses to start anything for a page that is not listening", async () => {
    expect((await post(runner, "/v1/start", { client: "nobody", id: "1", kind: "command", command: "echo hi" })).status).toBe(409);
  });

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
