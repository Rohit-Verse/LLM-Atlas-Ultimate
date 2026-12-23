/**
 * What the terminal shows: two streams, one per tab. The person's own shell,
 * and what Atlas and the project's checks run, which are separate processes.
 * They used to share a screen, so a build Atlas started printed into the middle
 * of a command somebody was typing.
 *
 * Kept outside React with a capped scrollback, so the terminal can be
 * collapsed, remounted or opened late and still show what happened.
 */

const MAX_SCROLLBACK = 400_000;

export type TerminalListener = (data: string) => void;

export class TerminalBus {
  private buffer = "";
  private listeners = new Set<TerminalListener>();
  private clearListeners = new Set<() => void>();

  /** Raw terminal data: `\r\n` line ends and ANSI escapes as-is. */
  write(data: string): void {
    if (!data) return;
    this.buffer += data;
    if (this.buffer.length > MAX_SCROLLBACK) {
      // Cut at a line boundary so the replay does not start mid-escape.
      const cut = this.buffer.indexOf("\n", this.buffer.length - MAX_SCROLLBACK);
      this.buffer = this.buffer.slice(cut < 0 ? this.buffer.length - MAX_SCROLLBACK : cut + 1);
    }
    for (const l of this.listeners) l(data);
  }

  /**
   * Plain text from a tool or a check, with line ends made terminal-safe. The
   * `$ command` lines stand out, and the app's own remarks step back.
   */
  writeAgent(text: string): void {
    const out = text
      .replace(/\r?\n/g, "\r\n")
      .split("\r\n")
      .map((line) => {
        if (line.startsWith("$ ") || line.startsWith(">>> ")) return `\x1b[38;5;208m${line}\x1b[0m`;
        return /^\[.*\]$/.test(line.trim()) ? `\x1b[2m${line}\x1b[0m` : line;
      })
      .join("\r\n");
    this.write(out);
  }

  /** Everything still held, for a terminal that mounts late. */
  scrollback(): string {
    return this.buffer;
  }

  clear(): void {
    this.buffer = "";
    for (const l of this.clearListeners) l();
  }

  subscribe(onData: TerminalListener, onClear?: () => void): () => void {
    this.listeners.add(onData);
    if (onClear) this.clearListeners.add(onClear);
    return () => {
      this.listeners.delete(onData);
      if (onClear) this.clearListeners.delete(onClear);
    };
  }
}

/** The person's own shell. */
export const shellBus = new TerminalBus();
/** What Atlas runs. */
export const atlasBus = new TerminalBus();
