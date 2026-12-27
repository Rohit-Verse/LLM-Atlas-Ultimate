/**
 * Commands and terminals the helper runs, all of whose output goes down one
 * line to the page that asked for them.
 *
 * One line, because a browser opens six connections to an address and no more:
 * with one for each server and terminal, the seventh would hang and with it
 * every file that is read.
 *
 * What a page started ends with that page. A server that answers is found from
 * what its program prints, and only counts once something speaks HTTP there.
 */
import http from "node:http";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

const isWin = process.platform === "win32";

/** The package that opens real terminals. Atlas works without it, a line at a time. */
export const pty = (() => {
  try {
    return createRequire(import.meta.url)("@lydell/node-pty");
  } catch {
    return null;
  }
})();

/** Kill a process and everything it started. */
export function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (isWin) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

// eslint-disable-next-line no-control-regex
const COLOURS = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g;
const SAYS_PORT = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})|\b(?:port|listening (?:on|at))\b[^\d\n]{0,16}(\d{4,5})\b/gi;

/** Ports a program's output names. */
export function portsIn(text) {
  const out = new Set();
  for (const m of text.replace(COLOURS, "").matchAll(SAYS_PORT)) {
    const port = Number(m[1] ?? m[2]);
    if (port > 0 && port < 65_536) out.add(port);
  }
  return [...out];
}

/** Where something answers in HTTP on this port, or null. */
export function answersAt(port, timeout = 1_500) {
  const one = (host) =>
    new Promise((done) => {
      const req = http.request({ host, port, method: "HEAD", path: "/", timeout, headers: { host: `localhost:${port}` } }, (res) => {
        res.resume();
        done(host);
      });
      req.on("timeout", () => {
        req.destroy();
        // It took the call and is slow to answer: that is how a dev server puts its first page together.
        done(req.socket?.bytesWritten ? host : null);
      });
      req.on("error", () => done(null));
      req.end();
    });
  return one("127.0.0.1").then((h) => h ?? one("::1"));
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{ root: string, shell: string | boolean, terminalShell?: string }} opts
 */
export function createPrograms(opts) {
  /** client → { send, programs, ports } */
  const lines = new Map();

  /** A page is listening from now on, until its connection closes. `skip`: ports that are Atlas's own. */
  function listen(client, res, skip) {
    lines.get(client)?.end();
    const programs = new Map();
    const ports = new Map();
    let open = true;
    const send = (o) => open && res.write(`${JSON.stringify(o)}\n`);
    const beat = setInterval(() => open && res.write("\n"), 15_000);
    const watch = setInterval(() => void look(), 2_000);
    const line = {
      skip,
      send,
      programs,
      ports,
      end() {
        if (!open) return;
        open = false;
        clearInterval(beat);
        clearInterval(watch);
        for (const p of programs.values()) p.kill();
        if (lines.get(client) === line) lines.delete(client);
        res.end();
      },
    };
    /** A server that went away without its program ending. */
    async function look() {
      for (const [port, p] of ports) {
        if (await answersAt(port)) p.missed = 0;
        else if (++p.missed > 1) close(port);
      }
    }
    const close = (port) => ports.delete(port) && send({ t: "port", port, open: false });
    line.close = close;
    res.on("close", line.end);
    lines.set(client, line);
    send({ t: "hi" });
  }

  async function found(line, id, port) {
    if (line.ports.has(port) || line.skip.has(port)) return;
    line.ports.set(port, { by: id, missed: 0, open: false });
    for (let i = 0; i < 60; i++) {
      const p = line.ports.get(port);
      if (!p || !line.programs.has(id)) break;
      if (await answersAt(port)) {
        p.missed = 0;
        p.open = true;
        return line.send({ t: "port", port, open: true, by: id });
      }
      await pause(400);
    }
    line.ports.delete(port);
  }

  function start({ client, id, kind, command, cwd, timeout, env, cols, rows }) {
    const line = lines.get(client);
    if (!line) return "Nobody is listening. Connect first.";
    if (typeof id !== "string" || !id || line.programs.has(id)) return "That id cannot be used.";
    let tail = "";
    const said = (d) => {
      line.send({ c: id, t: "o", d });
      tail = (tail + d).slice(-600);
      for (const port of portsIn(tail)) void found(line, id, port);
    };
    const ended = (code, timedOut = false) => {
      if (!line.programs.delete(id)) return;
      line.send({ c: id, t: "x", code, timedOut });
      for (const [port, p] of line.ports) if (p.by === id) line.close(port);
    };

    if (kind === "terminal") {
      if (!pty) return "No real terminal here.";
      const program = opts.terminalShell || (typeof opts.shell === "string" ? opts.shell : isWin ? "powershell.exe" : process.env.SHELL || "/bin/sh");
      const size = (n, or) => Math.min(500, Math.max(2, Math.round(Number(n)) || or));
      const term = pty.spawn(program, isWin && /powershell|pwsh/i.test(program) ? ["-NoLogo"] : [], {
        name: "xterm-256color",
        cwd,
        cols: size(cols, 80),
        rows: size(rows, 24),
        env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor", ...env },
      });
      line.programs.set(id, {
        write: (d) => term.write(d),
        resize: (c, r) => term.resize(size(c, 80), size(r, 24)),
        kill: () => {
          try {
            term.kill();
          } catch {
            /* already gone */
          }
        },
      });
      term.onData(said);
      term.onExit(({ exitCode }) => ended(exitCode ?? 0));
      return null;
    }

    const child = spawn(command, {
      cwd,
      shell: opts.shell,
      windowsHide: true,
      detached: !isWin,
      // Nobody can type into it, so a command that asks a question gets an end
      // of input at once instead of waiting for ever.
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: "0", CI: process.env.CI ?? "", ...env },
    });
    let timedOut = false;
    const timer = timeout ? setTimeout(() => ((timedOut = true), killTree(child)), timeout) : null;
    line.programs.set(id, { kill: () => killTree(child) });
    for (const from of [child.stdout, child.stderr]) {
      // A letter can be cut in two between one piece and the next.
      const dec = new StringDecoder("utf8");
      from.on("data", (d) => said(dec.write(d)));
    }
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      said(`${e.message}\n`);
      ended(127);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      ended(code ?? (timedOut ? 124 : 1), timedOut);
    });
    return null;
  }

  return {
    listen,
    start,
    /** The program a page started, to write into, resize or stop. */
    of: (client, id) => lines.get(client)?.programs.get(id),
    tell: (o) => lines.forEach((l) => l.send(o)),
    end: () => [...lines.values()].forEach((l) => l.end()),
  };
}
