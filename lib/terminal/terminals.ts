/**
 * The terminals of one project or chat: a tab each, with a shell of its own.
 * They go on whether or not they are on screen.
 */
import { TerminalBus } from "./bus";

export interface ShellSession {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  exit: Promise<number>;
}

export type OpenShell = (onData: (data: string) => void, size: { cols: number; rows: number }) => Promise<ShellSession | null>;

export interface TerminalRow {
  id: string;
  name: string;
  state: "off" | "starting" | "on";
}

interface Live {
  bus: TerminalBus;
  session: ShellSession | null;
  /** Counts the starts: one that is overtaken ends what it opened. */
  start: number;
  size: { cols: number; rows: number };
}

export interface TerminalsState {
  rows: readonly TerminalRow[];
  /** "waiting" until there is somewhere for a shell to run. */
  place: "waiting" | "ready" | "none";
}

export class Terminals {
  private state: TerminalsState = { rows: [], place: "waiting" };
  private live = new Map<string, Live>();
  private listeners = new Set<() => void>();
  private open: OpenShell | null = null;
  private count = 0;

  constructor() {
    this.add();
  }

  // For useSyncExternalStore.
  get = (): TerminalsState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(next: Partial<TerminalsState>): void {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((fn) => fn());
  }
  private mark(id: string, state: TerminalRow["state"]): void {
    this.set({ rows: this.state.rows.map((r) => (r.id === id ? { ...r, state } : r)) });
  }

  /** Where shells run from now on. Null when nowhere: the terminals say so. */
  connect(open: OpenShell | null): void {
    this.open = open;
    this.set({ place: open ? "ready" : "none" });
  }

  /** Another project: everything ends, and one empty terminal is left. */
  reset(): void {
    for (const id of [...this.live.keys()]) this.end(id);
    this.live.clear();
    this.open = null;
    this.count = 0;
    this.state = { rows: [], place: "waiting" };
    this.add();
  }

  add(): string {
    const id = `t${++this.count}`;
    this.live.set(id, { bus: new TerminalBus(), session: null, start: 0, size: { cols: 80, rows: 24 } });
    this.set({ rows: [...this.state.rows, { id, name: `Terminal ${this.count}`, state: "off" }] });
    return id;
  }

  bus(id: string): TerminalBus {
    return this.live.get(id)!.bus;
  }

  close(id: string): void {
    this.end(id);
    this.live.delete(id);
    this.set({ rows: this.state.rows.filter((r) => r.id !== id) });
  }

  private end(id: string): void {
    const t = this.live.get(id);
    if (!t) return;
    t.start++;
    t.session?.kill();
    t.session = null;
  }

  async start(id: string, cols: number, rows: number): Promise<void> {
    const t = this.live.get(id);
    const open = this.open;
    if (!t || !open || t.session || this.state.rows.find((r) => r.id === id)?.state !== "off") return;
    const mine = ++t.start;
    t.size = { cols, rows };
    this.mark(id, "starting");
    try {
      const session = await open((d) => t.start === mine && t.bus.write(d), { cols, rows });
      if (t.start !== mine) return session?.kill();
      if (!session) return this.connect(null);
      t.session = session;
      // The window may have found its size only while this was starting.
      if (t.size.cols !== cols || t.size.rows !== rows) session.resize(t.size.cols, t.size.rows);
      this.mark(id, "on");
      void session.exit.then(() => {
        if (t.session !== session) return;
        t.session = null;
        this.mark(id, "off");
        t.bus.write("\r\n\x1b[2mThe shell has ended. Press Enter to start a new one.\x1b[0m\r\n");
      });
    } catch (e) {
      if (t.start !== mine) return;
      this.mark(id, "off");
      t.bus.write(`\r\nThe shell could not start: ${(e as Error).message}\r\n`);
    }
  }

  input(id: string, data: string, size: { cols: number; rows: number }): void {
    const t = this.live.get(id);
    if (t?.session) t.session.write(data);
    else if (/[\r\n]/.test(data)) void this.start(id, size.cols, size.rows);
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.live.get(id);
    if (!t) return;
    t.size = { cols, rows };
    t.session?.resize(cols, rows);
  }

  /** A new shell in the same tab. */
  restart(id: string): void {
    this.end(id);
    this.live.get(id)?.bus.clear();
    this.mark(id, "off");
  }
}
