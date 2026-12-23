/**
 * Every command the agent runs, in the foreground or left in the background.
 *
 * `run` waits for a command, but does not hold the turn hostage to one that
 * never ends: a command still going at its timeout, or one that has started a
 * server and gone quiet, is moved to the background and keeps running. Killing
 * it (which is what a timeout used to do) threw away a build that needed ten
 * more seconds and every dev server started the ordinary way. A command that
 * stops to ask a question nobody can answer is stopped, and the question is
 * reported.
 *
 * `start` leaves a command in the background from the outset. Either way the
 * agent reads what has been printed since its last look with `bash_output` and
 * stops it with `kill_shell`.
 *
 * Shells belong to the page, not to a turn: a dev server started in one turn
 * is still serving the preview in the next. Output is kept per shell, capped,
 * so a chatty server cannot grow without bound.
 */

import type { ExecOptions, FileDelta, ProcessHandle, Workspace } from "../workspace";
import { waitingPrompt } from "./commands";

const MAX_KEPT = 200_000;
/** Finished shells kept for `bash_output`, newest first. */
const MAX_FINISHED = 12;
/** A command whose server is up counts as settled after this long without output. */
const SERVER_QUIET_MS = 1_500;
/** Output that ends in a question, and nothing more for this long: it is waiting for an answer. */
const PROMPT_QUIET_MS = 8_000;
const TICK_MS = 250;

export interface ShellInfo {
  id: string;
  command: string;
  startedAt: number;
  status: "running" | "exited" | "killed";
  exitCode?: number;
  endedAt?: number;
  /** The agent is waiting on it now. */
  foreground?: boolean;
  /** Ports it opened, for a server. */
  ports?: number[];
}

interface Shell extends ShellInfo {
  output: string;
  /** Characters dropped from the front by the cap. */
  dropped: number;
  /** Absolute offset the agent has read up to. */
  readTo: number;
  lastOutputAt: number;
  handle: ProcessHandle;
  /** Stop waiting on it: it moves to the background, or the user has stopped it. */
  release?: (why: MovedBy | "stopped") => void;
}

export interface ShellRead {
  info: ShellInfo;
  /** Output since the last read. */
  output: string;
  /** Some output was lost to the cap before it could be read. */
  skipped: boolean;
}

export type MovedBy = "timeout" | "server" | "user";

export interface RunOutcome {
  info: ShellInfo;
  /** Everything it has printed (up to the cap). */
  output: string;
  /** Set when it ended by itself. */
  code?: number;
  /** Set when it was left running in the background instead. */
  moved?: MovedBy;
  /** The question it stopped at. It has been killed: nobody could answer. */
  question?: string;
  /** Stopped by the user. */
  interrupted?: boolean;
  /** Files it changed, once it has ended. */
  changed?: FileDelta[];
}

export class ShellManager {
  private shells = new Map<string, Shell>();
  private seq = 0;
  private foregroundSeq = 0;
  private listeners = new Set<(list: ShellInfo[]) => void>();

  constructor(
    private ws: () => Workspace,
    private onTerminal?: (text: string) => void,
    private now: () => number = Date.now,
  ) {}

  private emit() {
    const list = this.list();
    for (const l of this.listeners) l(list);
  }

  /** Be told when a shell starts, exits, is moved or is killed. */
  subscribe(cb: (list: ShellInfo[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private async launch(command: string, opts: ExecOptions, foreground: boolean): Promise<Shell> {
    const id = foreground ? `fg-${++this.foregroundSeq}` : `bg-${++this.seq}`;
    this.onTerminal?.(foreground ? `$ ${command}\n` : `$ ${command}  [background ${id}]\n`);
    const shell: Shell = {
      id,
      command,
      startedAt: this.now(),
      status: "running",
      foreground,
      output: "",
      dropped: 0,
      readTo: 0,
      lastOutputAt: this.now(),
      handle: { exit: new Promise<number>(() => {}), kill() {} },
    };
    this.shells.set(id, shell);
    try {
      shell.handle = await this.ws().spawn(
        command,
        (chunk) => {
          shell.output += chunk;
          shell.lastOutputAt = this.now();
          if (shell.output.length > MAX_KEPT) {
            const cut = shell.output.length - MAX_KEPT;
            shell.output = shell.output.slice(cut);
            shell.dropped += cut;
          }
          this.onTerminal?.(chunk);
        },
        opts,
      );
    } catch (e) {
      this.shells.delete(id);
      throw e;
    }
    void shell.handle.exit.then((code) => {
      if (shell.status !== "running") return;
      shell.status = "exited";
      shell.exitCode = code;
      shell.endedAt = this.now();
      if (!shell.foreground) this.onTerminal?.(`[${shell.id} exited with code ${code}]\n`);
      this.prune();
      this.emit();
    });
    this.emit();
    return shell;
  }

  async start(command: string, opts: ExecOptions = {}): Promise<ShellInfo> {
    return this.info(await this.launch(command, opts, false));
  }

  /** Run a command and wait: until it ends, or until it has to be left running. */
  async run(command: string, opts: ExecOptions & { timeoutMs: number }): Promise<RunOutcome> {
    const { timeoutMs, ...exec } = opts;
    const shell = await this.launch(command, exec, true);

    type End = { code: number } | { moved: MovedBy } | { question: string } | { stopped: true };
    const end = await new Promise<End>((resolve) => {
      let done = false;
      const finish = (e: End) => {
        if (done) return;
        done = true;
        clearInterval(timer);
        shell.release = undefined;
        resolve(e);
      };
      shell.release = (why) => finish(why === "stopped" ? { stopped: true } : { moved: why });
      void shell.handle.exit.then((code) => finish({ code }));
      const timer = setInterval(() => {
        const t = this.now();
        const quiet = t - shell.lastOutputAt;
        if (shell.ports?.length && quiet >= SERVER_QUIET_MS) return finish({ moved: "server" });
        if (quiet >= PROMPT_QUIET_MS) {
          const question = waitingPrompt(shell.output);
          if (question) return finish({ question });
        }
        if (t - shell.startedAt >= timeoutMs) finish({ moved: "timeout" });
      }, TICK_MS);
    });

    if ("moved" in end) {
      this.toBackground(shell);
      shell.readTo = shell.dropped + shell.output.length;
      return { info: this.info(shell), output: shell.output, moved: end.moved };
    }
    if ("question" in end) {
      this.stop(shell);
      this.shells.delete(shell.id);
      this.emit();
      return { info: this.info(shell), output: shell.output, question: end.question };
    }
    this.shells.delete(shell.id);
    this.emit();
    const base = { info: this.info(shell), output: shell.output, changed: shell.handle.changed?.() };
    return "stopped" in end || shell.status === "killed" ? { ...base, interrupted: true } : { ...base, code: end.code };
  }

  /** Keep a finished command's output, so it can be searched with `bash_output`. */
  keep(command: string, output: string, exitCode: number): ShellInfo {
    const id = `bg-${++this.seq}`;
    const at = this.now();
    const kept: Shell = {
      id,
      command,
      startedAt: at,
      endedAt: at,
      status: "exited",
      exitCode,
      output: output.slice(-MAX_KEPT),
      dropped: Math.max(0, output.length - MAX_KEPT),
      readTo: 0,
      lastOutputAt: at,
      handle: { exit: Promise.resolve(exitCode), kill() {} },
    };
    this.shells.set(id, kept);
    this.prune();
    this.emit();
    return this.info(kept);
  }

  private toBackground(shell: Shell) {
    this.shells.delete(shell.id);
    shell.id = `bg-${++this.seq}`;
    shell.foreground = false;
    this.shells.set(shell.id, shell);
    this.onTerminal?.(`[moved to the background as ${shell.id}]\n`);
    this.emit();
  }

  /** The user's "carry on without it": the agent stops waiting, the command keeps running. */
  moveToBackground(id?: string): boolean {
    for (const s of this.shells.values()) {
      if (s.foreground && s.status === "running" && (!id || s.id === id) && s.release) {
        s.release("user");
        return true;
      }
    }
    return false;
  }

  /**
   * A port opened. The runtime does not say which process opened it, so it is
   * put down to the command being waited on, or else the one started last.
   */
  portOpened(port: number): void {
    const running = [...this.shells.values()].filter((s) => s.status === "running");
    const owner = running.find((s) => s.foreground) ?? running[running.length - 1];
    if (!owner || owner.ports?.includes(port)) return;
    owner.ports = [...(owner.ports ?? []), port];
    this.emit();
  }

  portClosed(port: number): void {
    for (const s of this.shells.values()) {
      if (s.ports?.includes(port)) s.ports = s.ports.filter((p) => p !== port);
    }
    this.emit();
  }

  private info(s: Shell): ShellInfo {
    return {
      id: s.id,
      command: s.command,
      startedAt: s.startedAt,
      status: s.status,
      exitCode: s.exitCode,
      endedAt: s.endedAt,
      ...(s.foreground ? { foreground: true } : {}),
      ...(s.ports?.length ? { ports: s.ports } : {}),
    };
  }

  /** What it has printed since the agent last looked. With a filter, all of it is searched. */
  read(id: string, filter?: RegExp): ShellRead | null {
    const s = this.shells.get(id);
    if (!s) return null;
    const start = filter ? 0 : Math.max(0, s.readTo - s.dropped);
    const skipped = !filter && s.readTo < s.dropped;
    let output = s.output.slice(start);
    if (filter) output = output.split("\n").filter((l) => filter.test(l)).join("\n");
    else s.readTo = s.dropped + s.output.length;
    return { info: this.info(s), output, skipped };
  }

  /** Wait until it ends, prints something matching `until`, or `timeoutMs` passes. */
  async waitFor(id: string, timeoutMs: number, until?: RegExp): Promise<void> {
    const s = this.shells.get(id);
    if (!s) return;
    const deadline = this.now() + timeoutMs;
    while (s.status === "running" && this.now() < deadline) {
      if (until && s.output.slice(Math.max(0, s.readTo - s.dropped)).split("\n").some((l) => until.test(l))) return;
      await Promise.race([s.handle.exit, new Promise((r) => setTimeout(r, TICK_MS))]);
    }
  }

  /** The last lines a shell printed, for a panel that shows it. Does not count as a read. */
  tail(id: string, chars = 4_000): string {
    return this.shells.get(id)?.output.slice(-chars) ?? "";
  }

  private stop(s: Shell) {
    if (s.status !== "running") return;
    s.status = "killed";
    s.endedAt = this.now();
    s.handle.kill();
  }

  kill(id: string): ShellInfo | null {
    const s = this.shells.get(id);
    if (!s) return null;
    if (s.status === "running") {
      this.stop(s);
      // Do not wait for the process to agree: some take their time to die.
      s.release?.("stopped");
      this.onTerminal?.(`[${s.foreground ? "stopped" : `${id} killed`}]\n`);
      this.prune();
      this.emit();
    }
    return this.info(s);
  }

  /** Stop what the agent is waiting on. Background shells keep running. */
  interrupt(): void {
    for (const s of [...this.shells.values()]) if (s.foreground) this.kill(s.id);
  }

  killAll(): void {
    for (const id of [...this.shells.keys()]) this.kill(id);
  }

  private prune() {
    const done = [...this.shells.values()].filter((s) => s.status !== "running" && !s.foreground);
    for (const s of done.slice(0, Math.max(0, done.length - MAX_FINISHED))) this.shells.delete(s.id);
  }

  list(): ShellInfo[] {
    return [...this.shells.values()].map((s) => this.info(s));
  }

  /** A running shell started with the same command, in the same place. */
  running(command: string): ShellInfo | null {
    const same = [...this.shells.values()].find((s) => s.status === "running" && !s.foreground && s.command === command);
    return same ? this.info(same) : null;
  }

  /** For the system prompt: what is still running. */
  describeRunning(): string {
    return this.list()
      .filter((s) => s.status === "running")
      .map((s) => `- ${s.id}: ${s.command}${s.ports?.length ? ` (port ${s.ports.join(", ")})` : ""}`)
      .join("\n");
  }
}
