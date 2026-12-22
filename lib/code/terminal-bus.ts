/**
 * Everything the terminal shows, as one stream: the interactive shell's
 * output, and the commands the agent and the checks run (which are separate
 * processes, so their output would otherwise never reach the screen).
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
   * Plain text from a tool or a check: line ends made terminal-safe, and
   * shown dim so it reads apart from what the user typed. A `$ command` line
   * is shown in the action colour.
   */
  writeAgent(text: string): void {
    const out = text
      .replace(/\r?\n/g, "\r\n")
      .split("\r\n")
      .map((line, i, all) => {
        if (!line) return line;
        if (line.startsWith("$ ") || line.startsWith(">>> ")) return `\x1b[38;5;208m${line}\x1b[0m`;
        if (/^\[.*\]$/.test(line.trim())) return `\x1b[2m${line}\x1b[0m`;
        return i < all.length ? `\x1b[2m${line}\x1b[0m` : line;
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

/** The page's one terminal stream. */
export const terminalBus = new TerminalBus();
