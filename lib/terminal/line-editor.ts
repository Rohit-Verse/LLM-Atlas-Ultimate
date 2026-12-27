/**
 * The line a person types in a terminal that has no shell process behind it:
 * arrows, history, Tab, paste, and the usual Ctrl keys. What the keys do is
 * what bash does with them.
 */
export interface LineEditorPorts {
  write: (data: string) => void;
  /** With its colours. Shown again after every command. */
  prompt: () => string;
  /** Run what was typed. "more" when it is not a whole command yet, such as an open quote. */
  run: (text: string, signal: AbortSignal) => Promise<"more" | void>;
  /** What the word before the caret can become. */
  complete?: (word: string, first: boolean) => Promise<string[]>;
}

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b\[[0-9;?]*[a-zA-Z]/g;
/** Characters, not halves of them. */
const cells = (s: string): number => [...s.replace(ESCAPES, "")].length;
const MORE = "> ";

const ARROWS: Record<string, "up" | "down" | "left" | "right" | "home" | "end" | "delete" | "word-left" | "word-right"> = {
  "[A": "up", OA: "up", "[B": "down", OB: "down", "[C": "right", OC: "right", "[D": "left", OD: "left",
  "[H": "home", OH: "home", "[1~": "home", "[F": "end", OF: "end", "[4~": "end", "[3~": "delete",
  "[1;5D": "word-left", b: "word-left", "[1;5C": "word-right", f: "word-right",
};

export class LineEditor {
  private line: string[] = [];
  private at = 0;
  private cols = 80;
  /** The row of the caret, counted from the prompt's. */
  private row = 0;
  private history: string[] = [];
  private back = 0;
  private kept: string[] = [];
  /** Lines of a command that goes on. */
  private before = "";
  private running: AbortController | null = null;
  /** Typed while a command ran, and what was pasted after a line end. */
  private waiting = "";
  private tabbed = false;

  constructor(private readonly p: LineEditorPorts) {}

  begin(): void {
    this.p.write(this.p.prompt());
  }

  resize(cols: number): void {
    this.cols = Math.max(10, cols);
  }

  /** Stop what runs. */
  stop(): void {
    this.running?.abort();
  }

  input(data: string): void {
    if (this.running) {
      // Ctrl+C is for what runs. Everything else is for after it.
      if (data.includes("\x03")) {
        this.waiting = "";
        this.p.write("^C\r\n");
        this.running.abort();
      } else this.waiting += data;
      return;
    }
    for (let i = 0; i < data.length; ) {
      if (data[i] === "\x1b") {
        const key = /^\x1b(\[[0-9;]*[A-Za-z~]|O[A-Z]|[bf])/.exec(data.slice(i)); // eslint-disable-line no-control-regex
        if (key) {
          this.move(ARROWS[key[1]]);
          i += key[0].length;
        } else i++;
        continue;
      }
      const c = String.fromCodePoint(data.codePointAt(i)!);
      i += c.length;
      if (c === "\n" && data[i - 2] === "\r") continue;
      if (c === "\r" || c === "\n") {
        this.waiting = data.slice(i);
        void this.enter();
        return;
      }
      if (c === "\t") {
        this.waiting = data.slice(i);
        void this.tab();
        return;
      }
      this.tabbed = false;
      this.key(c);
    }
  }

  private key(c: string): void {
    if (c >= " " && c !== "\x7f") {
      this.line.splice(this.at++, 0, c);
      // The common case: at the end of a line there is nothing to draw again.
      if (this.at === this.line.length && (cells(this.lead()) + this.line.length) % this.cols !== 0) this.p.write(c);
      else this.draw();
      this.row = Math.floor((cells(this.lead()) + this.at) / this.cols);
      return;
    }
    if (c === "\x7f" || c === "\b") {
      if (!this.at) return;
      this.line.splice(--this.at, 1);
    } else if (c === "\x01") this.at = 0;
    else if (c === "\x05") this.at = this.line.length;
    else if (c === "\x15") {
      this.line.splice(0, this.at);
      this.at = 0;
    }
    else if (c === "\x0b") this.line.splice(this.at);
    else if (c === "\x17") {
      const to = this.wordLeft();
      this.line.splice(to, this.at - to);
      this.at = to;
    } else if (c === "\x0c") {
      this.p.write("\x1b[2J\x1b[3J\x1b[H");
      this.row = 0;
    } else if (c === "\x03") {
      this.toEnd();
      this.p.write("^C\r\n");
      this.before = "";
      this.fresh();
      return;
    } else return;
    this.draw();
  }

  private move(key: (typeof ARROWS)[string] | undefined): void {
    const end = this.line.length;
    if (key === "left") this.at = Math.max(0, this.at - 1);
    else if (key === "right") this.at = Math.min(end, this.at + 1);
    else if (key === "home") this.at = 0;
    else if (key === "end") this.at = end;
    else if (key === "word-left") this.at = this.wordLeft();
    else if (key === "word-right") {
      while (this.at < end && this.line[this.at] === " ") this.at++;
      while (this.at < end && this.line[this.at] !== " ") this.at++;
    } else if (key === "delete") this.line.splice(this.at, 1);
    else if (key === "up" || key === "down") {
      const to = this.back + (key === "up" ? 1 : -1);
      if (to < 0 || to > this.history.length) return;
      if (!this.back) this.kept = this.line;
      this.back = to;
      this.line = to ? [...this.history[this.history.length - to]] : this.kept;
      this.at = this.line.length;
    } else return;
    this.draw();
  }

  private wordLeft(): number {
    let to = this.at;
    while (to && this.line[to - 1] === " ") to--;
    while (to && this.line[to - 1] !== " ") to--;
    return to;
  }

  private lead(): string {
    return this.before ? MORE : this.p.prompt();
  }

  /** The prompt and the line again, however many rows they take. */
  private draw(): void {
    const lead = cells(this.lead());
    const end = lead + this.line.length;
    let out = `${this.row ? `\x1b[${this.row}A` : ""}\r\x1b[J${this.lead()}${this.line.join("")}`;
    // A line that fills its row leaves the caret on it: the next row begins with the next character.
    if (end % this.cols === 0) out += " \r";
    const to = lead + this.at;
    const up = Math.floor(end / this.cols) - Math.floor(to / this.cols);
    out += `${up ? `\x1b[${up}A` : ""}\r${to % this.cols ? `\x1b[${to % this.cols}C` : ""}`;
    this.row = Math.floor(to / this.cols);
    this.p.write(out);
  }

  private toEnd(): void {
    if (this.at === this.line.length) return;
    this.at = this.line.length;
    this.draw();
  }

  private fresh(): void {
    this.line = [];
    this.at = this.row = this.back = 0;
    this.p.write(this.lead());
  }

  private async enter(): Promise<void> {
    this.toEnd();
    this.p.write("\r\n");
    const typed = this.line.join("");
    const text = this.before ? `${this.before}\n${typed}` : typed;
    if (text.trim()) {
      this.running = new AbortController();
      let more: "more" | void = undefined;
      try {
        more = await this.p.run(text, this.running.signal);
      } catch (e) {
        this.p.write(`${(e as Error).message}\r\n`);
      }
      this.running = null;
      this.before = more ? text : "";
      if (!more && this.history.at(-1) !== text && !text.includes("\n")) this.history.push(text);
    }
    this.fresh();
    this.goOn();
  }

  private async tab(): Promise<void> {
    const typed = this.line.slice(0, this.at).join("");
    const word = /(?:[^\s\\]|\\.)*$/.exec(typed)![0];
    const found = this.p.complete ? await this.p.complete(word.replace(/\\(.)/g, "$1"), !typed.slice(0, typed.length - word.length).trim()) : [];
    if (found.length) {
      let same = found[0];
      for (const f of found) while (!f.startsWith(same)) same = same.slice(0, -1);
      const safe = same.replace(/[ '"()&;$\\]/g, "\\$&") + (found.length === 1 && !same.endsWith("/") ? " " : "");
      if (safe !== word) {
        this.line.splice(this.at - [...word].length, [...word].length, ...safe);
        this.at += [...safe].length - [...word].length;
        this.draw();
      } else if (this.tabbed) {
        // The second Tab shows what there is to choose from.
        this.toEnd();
        this.p.write(`\r\n${found.slice(0, 60).join("  ")}\r\n`);
        this.row = 0;
        this.draw();
      }
      this.tabbed = true;
    }
    this.goOn();
  }

  private goOn(): void {
    const rest = this.waiting;
    this.waiting = "";
    if (rest) this.input(rest);
  }
}
