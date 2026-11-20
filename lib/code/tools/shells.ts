/**
 * Commands left running in the background: dev servers, watchers, long builds.
 *
 * `bash` with `run_in_background` starts one and returns its id at once; the
 * agent reads what it has printed since the last look with `bash_output` and
 * stops it with `kill_shell`. Output is kept per shell, capped, so a chatty dev
 * server cannot grow without bound.
 *
 * Shells belong to the page, not to a turn: a dev server started in one turn
 * is still serving the preview in the next.
 */

import type { ExecOptions, ProcessHandle, Workspace } from "../workspace";

const MAX_KEPT = 200_000;

export interface ShellInfo {
  id: string;
  command: string;
  startedAt: number;
  status: "running" | "exited" | "killed";
  exitCode?: number;
}

interface Shell extends ShellInfo {
  output: string;
  /** Characters dropped from the front by the cap. */
  dropped: number;
  /** Absolute offset the agent has read up to. */
  readTo: number;
  handle: ProcessHandle;
}

export interface ShellRead {
  info: ShellInfo;
  /** Output since the last read. */
  output: string;
  /** Some output was lost to the cap before it could be read. */
  skipped: boolean;
}

export class ShellManager {
  private shells = new Map<string, Shell>();
  private seq = 0;
  private listeners = new Set<(list: ShellInfo[]) => void>();

  constructor(
    private ws: () => Workspace,
    private onTerminal?: (text: string) => void,
  ) {}

  private emit() {
    const list = this.list();
    for (const l of this.listeners) l(list);
  }

  /** Be told when a shell starts, exits or is killed. */
  subscribe(cb: (list: ShellInfo[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async start(command: string, opts: ExecOptions = {}): Promise<ShellInfo> {
    const id = `bg-${++this.seq}`;
    this.onTerminal?.(`$ ${command}  [background ${id}]\n`);
    const shell: Shell = {
      id,
      command,
      startedAt: Date.now(),
      status: "running",
      output: "",
      dropped: 0,
      readTo: 0,
      handle: { exit: new Promise<number>(() => {}), kill() {} },
    };
    this.shells.set(id, shell);
    shell.handle = await this.ws().spawn(
      command,
      (chunk) => {
        shell.output += chunk;
        if (shell.output.length > MAX_KEPT) {
          const cut = shell.output.length - MAX_KEPT;
          shell.output = shell.output.slice(cut);
          shell.dropped += cut;
        }
        this.onTerminal?.(chunk);
      },
      opts,
    );
    void shell.handle.exit.then((code) => {
      if (shell.status === "running") {
        shell.status = "exited";
        shell.exitCode = code;
        this.onTerminal?.(`[${id} exited with code ${code}]\n`);
        this.emit();
      }
    });
    this.emit();
    return this.info(shell);
  }

  private info(s: Shell): ShellInfo {
    return { id: s.id, command: s.command, startedAt: s.startedAt, status: s.status, exitCode: s.exitCode };
  }

  read(id: string, filter?: RegExp): ShellRead | null {
    const s = this.shells.get(id);
    if (!s) return null;
    const start = Math.max(0, s.readTo - s.dropped);
    const skipped = s.readTo < s.dropped;
    let output = s.output.slice(start);
    s.readTo = s.dropped + s.output.length;
    if (filter) output = output.split("\n").filter((l) => filter.test(l)).join("\n");
    return { info: this.info(s), output, skipped };
  }

  kill(id: string): ShellInfo | null {
    const s = this.shells.get(id);
    if (!s) return null;
    if (s.status === "running") {
      s.handle.kill();
      s.status = "killed";
      this.onTerminal?.(`[${id} killed]\n`);
      this.emit();
    }
    return this.info(s);
  }

  killAll(): void {
    for (const id of this.shells.keys()) this.kill(id);
  }

  list(): ShellInfo[] {
    return [...this.shells.values()].map((s) => this.info(s));
  }

  /** For the system prompt: what is still running. */
  describeRunning(): string {
    const running = this.list().filter((s) => s.status === "running");
    if (!running.length) return "";
    return running.map((s) => `- ${s.id}: ${s.command}`).join("\n");
  }
}
