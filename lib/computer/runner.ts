/**
 * Atlas's end of the line to the person's own computer: the runner
 * (`runner/atlas-runner.mjs`), which only listens there.
 *
 * What is asked goes by single requests. What programs, servers and the Chrome
 * window have to say comes down one stream for the whole page, since a browser
 * opens only six connections to an address. Closing that stream ends
 * everything this page started.
 */

export interface RunnerInfo {
  name: string;
  root: string;
  version: string;
  readOnly: boolean;
  noExec: boolean;
  git: boolean;
  ripgrep: boolean;
  platform: string;
  /** It opens real terminals. */
  terminal?: boolean;
  /** It can open a Chrome window. */
  chrome?: boolean;
}

export interface RunnerCreds {
  url: string;
  token: string;
}

export class RunnerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Only this computer: anything else is not a runner Atlas should send a token to. */
export function isLocalRunnerUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && !!u.port;
  } catch {
    return false;
  }
}

const GONE = "Atlas cannot reach your computer. Is the helper still running there?";

const ask = (creds: RunnerCreds, route: string, body: unknown, signal?: AbortSignal) =>
  fetch(`${creds.url}${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${creds.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    cache: "no-store",
  }).catch((e: Error) => {
    if (e.name === "AbortError") throw e;
    throw new RunnerError(GONE, 0);
  });

export async function callRunner<T>(creds: RunnerCreds, route: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await ask(creds, route, body, signal);
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new RunnerError(j.error ?? `The helper answered ${res.status}.`, res.status);
  return j;
}

export async function runnerInfo(creds: RunnerCreds): Promise<RunnerInfo> {
  if (!isLocalRunnerUrl(creds.url)) throw new RunnerError("The address must be http://127.0.0.1:<port> or localhost.", 0);
  return callRunner<RunnerInfo>(creds, "/v1/info");
}

export interface Started {
  exit: Promise<{ code: number; timedOut: boolean }>;
  kill: () => void;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
}

export interface StartWhat {
  kind: "command" | "terminal";
  command?: string;
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
}

export interface RunnerLine {
  start: (what: StartWhat, onData: (d: string) => void) => Promise<Started>;
  onPort: (fn: (port: number, open: boolean) => void) => () => void;
  /** What the Chrome window tells by itself. */
  onPage: (fn: (news: unknown) => void) => () => void;
  /** The line is there, or an error says why it is not. */
  ready: () => Promise<void>;
  close: () => void;
}

type Said = { c: string; t: "o"; d: string } | { c: string; t: "x"; code: number; timedOut: boolean } | { t: "port"; port: number; open: boolean } | { t: "page"; n: unknown } | { t: "hi" };

const lines = new Map<string, RunnerLine>();

/** The one line of this page to that runner. */
export function lineOf(creds: RunnerCreds): RunnerLine {
  const key = `${creds.url} ${creds.token}`;
  const had = lines.get(key);
  if (had) return had;
  const line = openLine(creds);
  lines.set(key, line);
  return line;
}

const newId = () => crypto.randomUUID();

function openLine(creds: RunnerCreds): RunnerLine {
  const client = newId();
  const programs = new Map<string, { data: (d: string) => void; end: (x: { code: number; timedOut: boolean }) => void }>();
  const onPort = new Set<(port: number, open: boolean) => void>();
  const onPage = new Set<(n: unknown) => void>();
  const open = new Set<number>();
  let up: Promise<void> | null = null;
  let ctrl: AbortController | null = null;

  const hear = (m: Said) => {
    if (m.t === "o") programs.get(m.c)?.data(m.d);
    else if (m.t === "x") {
      const p = programs.get(m.c);
      programs.delete(m.c);
      p?.end({ code: m.code, timedOut: m.timedOut });
    } else if (m.t === "port") {
      if (m.open) open.add(m.port);
      else open.delete(m.port);
      onPort.forEach((f) => f(m.port, m.open));
    } else if (m.t === "page") onPage.forEach((f) => f(m.n));
  };

  const listen = async (): Promise<void> => {
    const mine = (ctrl = new AbortController());
    const res = await ask(creds, "/v1/listen", { client }, mine.signal);
    if (!res.ok || !res.body) throw new RunnerError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? GONE, res.status);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const more = async (): Promise<boolean> => {
      const { done, value } = await reader.read();
      if (done) return false;
      buf += dec.decode(value, { stream: true });
      for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
        const one = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (one.trim()) hear(JSON.parse(one) as Said);
      }
      return true;
    };
    // The first piece is its hello: from then on it can be asked to start things.
    await more();
    void (async () => {
      try {
        while (await more());
      } catch {
        /* the line broke: said below */
      }
      if (ctrl === mine) {
        up = null;
        ctrl = null;
      }
      for (const [id, p] of programs) {
        programs.delete(id);
        p.end({ code: 143, timedOut: false });
      }
      for (const port of open) onPort.forEach((f) => f(port, false));
      open.clear();
      onPage.forEach((f) => f({ kind: "closed" }));
    })();
  };
  const ready = () =>
    (up ??= listen().catch((e) => {
      up = null;
      throw e;
    }));

  return {
    ready,
    async start(what, onData) {
      await ready();
      const id = newId();
      let end: (x: { code: number; timedOut: boolean }) => void = () => {};
      const exit = new Promise<{ code: number; timedOut: boolean }>((r) => (end = r));
      programs.set(id, { data: onData, end });
      try {
        await callRunner(creds, "/v1/start", { client, id, ...what });
      } catch (e) {
        programs.delete(id);
        // Refused, which is an answer like that of a command that failed.
        if (what.kind === "terminal" || !(e instanceof RunnerError) || !e.status) throw e;
        onData(e.message);
        end({ code: 126, timedOut: false });
      }
      // One after another: what is typed must arrive in the order it was typed.
      let typed = "";
      let sending = false;
      const send = async () => {
        if (sending) return;
        sending = true;
        while (typed) {
          const d = typed;
          typed = "";
          await callRunner(creds, "/v1/input", { client, id, d }).catch(() => {});
        }
        sending = false;
      };
      return {
        exit,
        kill: () => void callRunner(creds, "/v1/stop", { client, id }).catch(() => {}),
        write(d) {
          typed += d;
          void send();
        },
        resize: (cols, rows) => void callRunner(creds, "/v1/resize", { client, id, cols, rows }).catch(() => {}),
      };
    },
    onPort(fn) {
      onPort.add(fn);
      return () => onPort.delete(fn);
    },
    onPage(fn) {
      onPage.add(fn);
      return () => onPage.delete(fn);
    },
    close() {
      ctrl?.abort();
      lines.delete(`${creds.url} ${creds.token}`);
    },
  };
}
