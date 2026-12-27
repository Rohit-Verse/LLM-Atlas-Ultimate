#!/usr/bin/env node
/**
 * Atlas runner: lets Atlas Code work on a folder on this computer.
 *
 *   node runner/atlas-runner.mjs --root ~/code/my-app
 *   (or: npm run runner -- --root ~/code/my-app)
 *
 * A small HTTP server that needs nothing but Node; with `@lydell/node-pty`
 * beside it the terminals are real ones. It binds 127.0.0.1 only, so
 * nothing else on the network can reach it, and every request must carry the
 * pairing token printed at start-up. Requests from a web page must come from
 * an allowed origin (Atlas itself), and the Host header must name this machine,
 * which stops a DNS-rebinding page from talking to it under another name.
 *
 * Every path is confined to the root folder by its real path, so neither `..`
 * nor a symlink inside the folder can reach a file outside it. `--read-only`
 * refuses every write and command; `--no-exec` keeps file access but refuses
 * commands. `.git` internals are never written through the file API.
 *
 * What it does: list, read, write and delete files; search them (ripgrep when
 * installed); run commands and terminals (`programs.mjs`); show the servers of
 * this computer inside Atlas (`preview.mjs`); open a Chrome window of its own
 * (`chrome.mjs`); and a fixed list of git subcommands, run without a shell. See SECURITY.md for the threat model.
 */

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defaultProfile, findChrome, openChrome } from "./chrome.mjs";
import { site, throughTo } from "./preview.mjs";
import { createPrograms, killTree, pty } from "./programs.mjs";

export const RUNNER_VERSION = "2";
export const DEFAULT_PORT = 4377;
export const DEFAULT_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
];

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "__pycache__", ".venv", "venv", ".cache", "dist", "build", "target", ".turbo"]);
const MAX_BODY = 30 * 1024 * 1024;
const MAX_FILE = 10 * 1024 * 1024;
const MAX_LIST = 20_000;
const MAX_GREP = 2_000;
const MAX_GIT_OUTPUT = 400_000;
const DEFAULT_TIMEOUT = 120_000;
const MAX_TIMEOUT = 600_000;

/** Git subcommands the agent may run. Anything else (config, hooks, submodule, clone) is refused. */
const GIT_READ = new Set(["status", "diff", "log", "show", "branch", "rev-parse", "ls-files", "blame", "remote", "tag"]);
const GIT_WRITE = new Set(["add", "commit", "restore", "checkout", "switch", "stash", "reset", "push", "pull", "fetch", "merge", "rm", "mv"]);
/** Options that could point git at another repository or run another program. */
const GIT_FORBIDDEN = /^(-c|-C|--git-dir|--work-tree|--exec-path|--upload-pack|--receive-pack|--config-env|--namespace|-o|--server-option)(=|$)/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isWin = process.platform === "win32";
const norm = (p) => (isWin ? p.toLowerCase() : p);
const inside = (p, root) => norm(p) === norm(root) || norm(p).startsWith(norm(root) + path.sep);

function hasCommand(cmd, args = ["--version"]) {
  try {
    return spawnSync(cmd, args, { stdio: "ignore", windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function looksBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf.subarray(0, Math.min(buf.length, 64_000)));
    return false;
  } catch {
    return buf.length <= 64_000;
  }
}

/** A simple glob matcher for the search filter: `*`, `**`, `?`, `{a,b}`. */
function globRe(glob) {
  const expand = (g) => {
    const m = /\{([^{}]*)\}/.exec(g);
    return m ? m[1].split(",").flatMap((alt) => expand(g.slice(0, m.index) + alt + g.slice(m.index + m[0].length))) : [g];
  };
  const one = (g) => {
    let re = "";
    for (let i = 0; i < g.length; i++) {
      const c = g[i];
      if (c === "*" && g[i + 1] === "*") {
        re += g[i + 2] === "/" ? "(?:.*/)?" : ".*";
        i += g[i + 2] === "/" ? 2 : 1;
      } else if (c === "*") re += "[^/]*";
      else if (c === "?") re += "[^/]";
      else re += /[.+^$()|[\]\\]/.test(c) ? `\\${c}` : c;
    }
    return g.includes("/") ? re : `(?:.*/)?${re}`;
  };
  return new RegExp(`^(?:${expand(glob.trim()).map(one).join("|")})$`);
}

/**
 * Start a runner. Returns once it is listening.
 *
 * @param {{ root: string, token?: string, origins?: string[], readOnly?: boolean, noExec?: boolean,
 *   port?: number, host?: string, shell?: string | boolean }} opts
 */
export async function createRunner(opts) {
  const realRoot = await fs.realpath(path.resolve(opts.root));
  const rootStat = await fs.stat(realRoot);
  if (!rootStat.isDirectory()) throw new Error(`${realRoot} is not a folder`);
  const token = opts.token || crypto.randomBytes(24).toString("base64url");
  const origins = new Set((opts.origins?.length ? opts.origins : DEFAULT_ORIGINS).map((o) => o.replace(/\/+$/, "")));
  const readOnly = !!opts.readOnly;
  const noExec = readOnly || !!opts.noExec;
  const host = opts.host || "127.0.0.1";
  const shell = opts.shell ?? true;
  const git = hasCommand("git");
  const rg = hasCommand("rg");
  let port = 0;

  /** A request path, confined to the root by its real path. */
  async function resolve(rel, { write = false } = {}) {
    if (typeof rel !== "string" || !rel.trim() || rel.includes("\0")) throw new HttpError(400, "path is required");
    const clean = rel.replace(/\\/g, "/").trim();
    if (clean.startsWith("/") || /^[a-zA-Z]:/.test(clean)) throw new HttpError(403, "absolute paths are not allowed");
    const parts = clean.split("/").filter((p) => p && p !== ".");
    if (!parts.length) throw new HttpError(400, "path is required");
    if (parts.includes("..")) throw new HttpError(403, "path may not contain ..");
    if (write && parts[0] === ".git") throw new HttpError(403, "the .git folder is not writable through Atlas");
    const abs = path.join(realRoot, ...parts);
    // The nearest part of the path that exists must really be inside the root,
    // which catches a symlink anywhere along the way.
    let probe = abs;
    for (;;) {
      try {
        const real = await fs.realpath(probe);
        if (!inside(real, realRoot)) throw new HttpError(403, "path leaves the project folder");
        break;
      } catch (e) {
        if (e instanceof HttpError) throw e;
        if (e.code !== "ENOENT") throw e;
        const up = path.dirname(probe);
        if (up === probe || !inside(up, realRoot)) throw new HttpError(403, "path leaves the project folder");
        probe = up;
      }
    }
    return { abs, rel: parts.join("/") };
  }

  async function walk(startRel = "") {
    const out = [];
    const start = startRel ? (await resolve(startRel)).abs : realRoot;
    const stack = [start];
    while (stack.length && out.length < MAX_LIST) {
      const dir = stack.pop();
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue; // never followed: a link could lead out
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) stack.push(full);
        } else if (e.isFile()) {
          let size = 0;
          let mtime = 0;
          try {
            const st = await fs.stat(full);
            size = st.size;
            mtime = Math.round(st.mtimeMs);
          } catch {
            continue;
          }
          out.push({ path: path.relative(realRoot, full).split(path.sep).join("/"), size, mtime });
          if (out.length >= MAX_LIST) break;
        }
      }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async function grep(body) {
    const pattern = String(body.pattern ?? "");
    if (!pattern) throw new HttpError(400, "pattern is required");
    let re;
    try {
      re = new RegExp(pattern, body.ignoreCase ? "i" : "");
    } catch (e) {
      throw new HttpError(400, `not a valid regular expression: ${e.message}`);
    }
    const scope = body.path ? (await resolve(body.path)).rel : "";
    const filter = body.glob ? globRe(String(body.glob)) : null;
    /** What is in a file of keys is only found by who asks for that very file. */
    const open = (m) => m.path === scope || !/(^|\/)\.env(\.(?!example$|sample$|template$|dist$)[\w-]+)*$|(^|\/)\.(ssh|aws|npmrc|netrc)(\/|$)|\.(pem|key|p12|pfx)$/i.test(m.path);
    const max = Math.min(MAX_GREP, Math.max(1, Number(body.maxResults) || MAX_GREP));
    const matches = [];
    if (rg) {
      const args = ["--json", "--max-filesize", "1M", ...(body.ignoreCase ? ["-i"] : []), ...(body.glob ? ["--glob", String(body.glob)] : []), "-e", pattern, scope || "."];
      const res = spawnSync("rg", args, { cwd: realRoot, encoding: "utf8", maxBuffer: 50 * 1024 * 1024, windowsHide: true });
      for (const line of (res.stdout || "").split("\n")) {
        if (!line.startsWith('{"type":"match"')) continue;
        try {
          const m = JSON.parse(line).data;
          matches.push({ path: m.path.text.replace(/^\.\//, "").split(path.sep).join("/"), line: m.line_number, text: String(m.lines.text ?? "").replace(/\r?\n$/, "").slice(0, 500) });
        } catch {
          /* skip */
        }
        if (matches.length >= max) break;
      }
      return { matches: matches.filter(open), engine: "ripgrep" };
    }
    for (const f of await walk(scope)) {
      if (f.size > 1_000_000 || !open(f) || (filter && !filter.test(f.path))) continue;
      let buf;
      try {
        buf = await fs.readFile(path.join(realRoot, f.path));
      } catch {
        continue;
      }
      if (looksBinary(buf)) continue;
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (re.test(lines[i])) {
          matches.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 500) });
          if (matches.length >= max) return { matches, engine: "builtin" };
        }
      }
    }
    return { matches, engine: "builtin" };
  }

  async function runGit(args) {
    if (!git) throw new HttpError(501, "git is not installed on this computer");
    if (!Array.isArray(args) || !args.length || args.some((a) => typeof a !== "string")) throw new HttpError(400, "args must be a list of strings");
    const sub = args[0];
    if (GIT_FORBIDDEN.test(sub) || args.some((a) => GIT_FORBIDDEN.test(a))) throw new HttpError(403, `that git option is not allowed`);
    if (!GIT_READ.has(sub) && !GIT_WRITE.has(sub)) throw new HttpError(403, `git ${sub} is not allowed`);
    if (readOnly && !GIT_READ.has(sub)) throw new HttpError(403, "the runner is read-only");
    // `remote` and `tag` may only list.
    if ((sub === "remote" || sub === "tag") && args.slice(1).some((a) => !/^(-v|--verbose|-l|--list)$/.test(a))) {
      throw new HttpError(403, `git ${sub} may only list`);
    }
    return new Promise((resolveRun) => {
      const child = spawn("git", args, { cwd: realRoot, shell: false, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
      let out = "";
      let err = "";
      const cap = (s, d) => (s.length < MAX_GIT_OUTPUT ? s + d : s);
      child.stdout.on("data", (d) => (out = cap(out, d.toString("utf8"))));
      child.stderr.on("data", (d) => (err = cap(err, d.toString("utf8"))));
      const timer = setTimeout(() => killTree(child), 120_000);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolveRun({ code: code ?? 1, stdout: out.slice(0, MAX_GIT_OUTPUT), stderr: err.slice(0, MAX_GIT_OUTPUT) });
      });
      child.on("error", (e) => {
        clearTimeout(timer);
        resolveRun({ code: 127, stdout: "", stderr: String(e.message) });
      });
    });
  }

  const programs = createPrograms({ root: realRoot, shell, terminalShell: opts.terminalShell });
  /** Where Atlas itself runs, for the page that asks: it is not one of the person's servers. */
  const atlasPort = (origin) => (origin ? Number(new URL(origin).port) || 0 : 0);

  /** Start a command or a terminal, whose output goes to the page that asked. */
  async function start(body) {
    if (noExec) throw new HttpError(403, readOnly ? "the runner is read-only" : "commands are turned off (--no-exec)");
    const terminal = body.kind === "terminal";
    const command = String(body.command ?? "").trim();
    if (!command && !terminal) throw new HttpError(400, "command is required");
    const cwd = body.cwd ? (await resolve(body.cwd)).abs : realRoot;
    const env = Object.fromEntries(
      Object.entries(body.env && typeof body.env === "object" ? body.env : {}).filter(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && typeof v === "string"),
    );
    const timeout = terminal || body.timeoutMs === 0 ? 0 : Math.min(MAX_TIMEOUT, Math.max(1_000, Number(body.timeoutMs) || DEFAULT_TIMEOUT));
    const no = programs.start({ client: body.client, id: body.id, kind: body.kind, command, cwd, timeout, env, cols: body.cols, rows: body.rows });
    if (no) throw new HttpError(409, no);
  }

  // ── Pages: the person's servers, and those Atlas sends ──
  const through = new Map();
  /** An address under which Atlas can show a server of this computer. */
  async function preview(body, origin) {
    const to = Number(body.port);
    if (!Number.isInteger(to) || to < 1 || to > 65_535) throw new HttpError(400, "port is required");
    if (to === port || to === atlasPort(origin)) throw new HttpError(403, "that is Atlas itself");
    const script = String(body.script ?? "");
    const had = through.get(to);
    if (had) {
      had.use(script);
      return { url: had.url, real: `http://localhost:${to}/` };
    }
    const made = await throughTo(to, script);
    if (!made) throw new HttpError(404, `nothing answers on port ${to}`);
    // Asked for twice at once: one is enough.
    if (through.has(to)) made.close();
    else through.set(to, made);
    return { url: through.get(to).url, real: `http://localhost:${to}/` };
  }
  const sites = new Map();
  async function putSite(body) {
    const id = String(body.id ?? "");
    if (!id || !body.files || typeof body.files !== "object") throw new HttpError(400, "id and files are required");
    if (sites.size > 20 && !sites.has(id)) throw new HttpError(409, "too many pages");
    let s = sites.get(id);
    if (!s) {
      // What starts with a dot is not for showing: that is where secrets are.
      s = await site(body.folder ? async (p) => (p.split("/").some((x) => x.startsWith(".")) ? null : fs.readFile((await resolve(p)).abs)) : undefined);
      sites.set(id, s);
    }
    s.put(Object.fromEntries(Object.entries(body.files).filter(([, v]) => typeof v === "string")));
    return { url: s.url };
  }

  // ── The Chrome window ──
  const binary = noExec || opts.noChrome ? null : findChrome();
  let chrome = null;
  let starting = null;
  async function useChrome(body) {
    if (!binary) throw new HttpError(noExec || opts.noChrome ? 403 : 501, noExec || opts.noChrome ? "Chrome is turned off for this runner" : "Chrome was not found on this computer");
    if (body.op === "open") {
      starting ??= chrome?.alive()
        ? Promise.resolve(chrome)
        : openChrome({
            binary,
            profile: opts.chromeProfile || defaultProfile(),
            headless: !!opts.chromeHeadless,
            onNews: (n) => programs.tell({ t: "page", n }),
            onGone: () => {
              chrome = null;
              programs.tell({ t: "page", n: { kind: "closed" } });
            },
          });
      try {
        chrome = await starting;
      } catch (e) {
        throw new HttpError(502, /closed|start/.test(e.message) ? "Chrome did not start. If a Chrome window that Atlas opened before is still there, close it and try again." : e.message);
      } finally {
        starting = null;
      }
      const n = (v, most) => Math.min(most, Math.max(200, Math.round(Number(v)) || 0));
      const size = body.size ? { width: n(body.size.width, 3_000), height: n(body.size.height, 3_000), mobile: !!body.size.mobile } : null;
      await chrome.open(String(body.url ?? ""), { script: String(body.script ?? ""), size });
      return { url: chrome.url() };
    }
    if (body.op === "close") {
      chrome?.close();
      return {};
    }
    if (!chrome?.alive()) throw new HttpError(410, "The Chrome window is not open.");
    if (body.op === "front") return (await chrome.front(), {});
    const patience = Math.min(30_000, Math.max(1_000, Number(body.patience) || 12_000));
    if (body.op === "run") return chrome.run(String(body.code ?? ""), patience);
    if (["look", "act", "faults"].includes(body.op)) return chrome.ask(body.op, body.args, patience);
    throw new HttpError(400, "that is not something Chrome does here");
  }

  async function readBody(req) {
    const chunks = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > MAX_BODY) throw new HttpError(413, "request too large");
      chunks.push(c);
    }
    if (!n) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new HttpError(400, "body must be JSON");
    }
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const json = (status, obj) => {
      if (res.headersSent) return res.end();
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify(obj));
    };
    try {
      // DNS rebinding: a page on evil.example that resolves to 127.0.0.1 still says so in Host.
      const hostHeader = String(req.headers.host || "").toLowerCase();
      const okHosts = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
      if (!okHosts.includes(hostHeader)) throw new HttpError(403, "unexpected Host header");

      if (origin !== undefined) {
        if (!origins.has(origin)) throw new HttpError(403, `origin ${origin} is not allowed; start the runner with --origin ${origin}`);
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "authorization, content-type");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Max-Age", "600");
        // Chrome's Private Network Access: a page asking to reach this machine.
        if (req.headers["access-control-request-private-network"] === "true") {
          res.setHeader("Access-Control-Allow-Private-Network", "true");
        }
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        return res.end();
      }

      const auth = String(req.headers.authorization || "");
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!given || !safeEqual(given, token)) throw new HttpError(401, "missing or wrong pairing token");

      const url = new URL(req.url || "/", `http://${hostHeader}`);
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /v1/info") {
        return json(200, {
          name: path.basename(realRoot),
          root: realRoot,
          version: RUNNER_VERSION,
          readOnly,
          noExec,
          git,
          ripgrep: rg,
          platform: process.platform,
          terminal: !noExec && !!pty,
          chrome: !!binary,
        });
      }
      if (req.method !== "POST") throw new HttpError(404, "not found");
      const body = await readBody(req);

      switch (url.pathname) {
        case "/v1/list":
          return json(200, { files: await walk(body.path ? String(body.path) : "") });
        case "/v1/stat": {
          const { abs } = await resolve(body.path);
          try {
            const st = await fs.stat(abs);
            return json(200, { exists: true, type: st.isDirectory() ? "dir" : "file", size: st.size });
          } catch {
            return json(200, { exists: false });
          }
        }
        case "/v1/read": {
          const { abs } = await resolve(body.path);
          let st;
          try {
            st = await fs.stat(abs);
          } catch {
            throw new HttpError(404, `${body.path} does not exist`);
          }
          if (!st.isFile()) throw new HttpError(400, `${body.path} is not a file`);
          if (st.size > MAX_FILE) throw new HttpError(413, `${body.path} is over 10 MB`);
          const buf = await fs.readFile(abs);
          return looksBinary(buf) ? json(200, { binary: true, base64: buf.toString("base64") }) : json(200, { content: buf.toString("utf8") });
        }
        case "/v1/write": {
          if (readOnly) throw new HttpError(403, "the runner is read-only");
          const { abs } = await resolve(body.path, { write: true });
          const data = typeof body.base64 === "string" ? Buffer.from(body.base64, "base64") : Buffer.from(String(body.content ?? ""), "utf8");
          if (data.length > MAX_FILE) throw new HttpError(413, "file is over 10 MB");
          await fs.mkdir(path.dirname(abs), { recursive: true });
          // The directory just made must still be inside (a symlinked parent could appear mid-way).
          if (!inside(await fs.realpath(path.dirname(abs)), realRoot)) throw new HttpError(403, "path leaves the project folder");
          await fs.writeFile(abs, data);
          return json(200, { ok: true });
        }
        case "/v1/delete": {
          if (readOnly) throw new HttpError(403, "the runner is read-only");
          const { abs } = await resolve(body.path, { write: true });
          const st = await fs.lstat(abs).catch(() => null);
          if (!st) throw new HttpError(404, `${body.path} does not exist`);
          if (st.isDirectory()) throw new HttpError(400, "only files can be deleted");
          await fs.unlink(abs);
          return json(200, { ok: true });
        }
        case "/v1/grep":
          return json(200, await grep(body));
        case "/v1/git":
          return json(200, await runGit(body.args));
        case "/v1/listen": {
          const client = String(body.client ?? "");
          if (!client) throw new HttpError(400, "client is required");
          res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
          return programs.listen(client, res, new Set([port, atlasPort(origin)]));
        }
        case "/v1/start":
          return (await start(body), json(200, { ok: true }));
        case "/v1/input":
          return (programs.of(body.client, body.id)?.write?.(String(body.d ?? "")), json(200, { ok: true }));
        case "/v1/resize":
          return (programs.of(body.client, body.id)?.resize?.(body.cols, body.rows), json(200, { ok: true }));
        case "/v1/stop":
          return (programs.of(body.client, body.id)?.kill(), json(200, { ok: true }));
        case "/v1/preview":
          return json(200, await preview(body, origin));
        case "/v1/site":
          return json(200, await putSite(body));
        case "/v1/chrome":
          return json(200, await useChrome(body).catch((e) => {
            throw e instanceof HttpError ? e : new HttpError(422, e.message);
          }));
        default:
          throw new HttpError(404, "not found");
      }
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      json(status, { error: e instanceof HttpError ? e.message : `runner error: ${e.message}` });
    }
  });

  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? DEFAULT_PORT, host, () => resolveListen());
  });
  port = server.address().port;
  return {
    server,
    port,
    token,
    root: realRoot,
    url: `http://${host}:${port}`,
    close: () => {
      programs.end();
      chrome?.close();
      for (const s of [...through.values(), ...sites.values()]) s.close();
      return new Promise((r) => {
        server.close(() => r());
        server.closeAllConnections?.();
      });
    },
  };
}

function parseArgs(argv) {
  const out = { origins: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--root") out.root = next();
    else if (a === "--port") out.port = Number(next());
    else if (a === "--origin") out.origins.push(next());
    else if (a === "--token") out.token = next();
    else if (a === "--atlas") out.atlas = next();
    else if (a === "--shell") out.shell = next();
    else if (a === "--read-only") out.readOnly = true;
    else if (a === "--no-exec") out.noExec = true;
    else if (a === "--no-chrome") out.noChrome = true;
    else if (a === "--chrome-headless") out.chromeHeadless = true;
    else if (a === "--chrome-profile") out.chromeProfile = next();
    else if (a === "--terminal") out.terminalShell = next();
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  return out;
}

const HELP = `Atlas runner: let Atlas Code work on a folder on this computer.

  node runner/atlas-runner.mjs --root <folder> [options]
  (npm run runner -- --root <folder> also works where npm scripts may run)

  --root <folder>   The folder Atlas may use (default: the current folder)
  --port <n>        Port on 127.0.0.1 (default ${DEFAULT_PORT})
  --origin <url>    An Atlas address allowed to connect; repeat for more
                    (default: http://localhost:3000 and :3001)
  --atlas <url>     The Atlas address the link opens, which may then connect
  --read-only       Atlas may read files but not change them or run commands
  --no-exec         Atlas may read and write files but not run commands
  --token <t>       Use this pairing token instead of a random one
  --shell <path>    The shell commands run in (default: the system shell)
  --terminal <path> The shell your own terminals open with
  --no-chrome       Atlas may not open a Chrome window
`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  // The Atlas the link is for may use it, without having to be named twice.
  const origins = [...new Set([...(args.origins.length ? args.origins : args.atlas ? [] : DEFAULT_ORIGINS), ...(args.atlas ? [new URL(args.atlas).origin] : [])])];
  const runner = await createRunner({
    root: args.root || process.cwd(),
    port: args.port,
    origins,
    token: args.token,
    readOnly: args.readOnly,
    noExec: args.noExec,
    noChrome: args.noChrome,
    chromeHeadless: args.chromeHeadless,
    chromeProfile: args.chromeProfile,
    terminalShell: args.terminalShell,
    shell: args.shell ?? true,
  });
  const atlas = (args.atlas || origins.find((o) => o.includes("localhost")) || origins[0]).replace(/\/+$/, "");
  const link = `${atlas}/code/connect#runner=${encodeURIComponent(runner.url)}&token=${encodeURIComponent(runner.token)}`;
  const mode = args.readOnly ? "only read files" : args.noExec ? "read and change files, and run nothing" : "read and change files, and run commands";
  process.stdout.write(
    [
      ``,
      `  Atlas may now work in ${runner.root}`,
      `  It may ${mode}. Only this computer can reach it, and only ${origins.join(" and ")}.`,
      ``,
      `  Open this link to connect. It holds the key, so do not share it:`,
      `  ${link}`,
      ``,
      `  Stop with Ctrl+C.`,
      ``,
    ].join("\n"),
  );
  const stop = () => runner.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  // The window it runs in was closed.
  process.on("SIGHUP", stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    process.stderr.write(`atlas-runner: ${e.message}\n`);
    process.exit(1);
  });
}
