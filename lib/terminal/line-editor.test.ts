import { describe, expect, it } from "vitest";
import { LineEditor } from "./line-editor";
import { Terminals, type ShellSession } from "./terminals";

/** As much of a terminal as the editor uses: where characters end up. */
class Screen {
  rows: string[][] = [[]];
  x = 0;
  y = 0;
  constructor(private cols: number) {}
  write = (data: string) => {
    // eslint-disable-next-line no-control-regex
    for (const m of data.replace(/\x1b\[[0-9;]*m/g, "").matchAll(/\x1b\[(\d*)([ACJ])|\r|\n|[^\x1b]/gu)) {
      const n = Number(m[1] || 1);
      if (m[2] === "A") this.y -= n;
      else if (m[2] === "C") this.x += n;
      else if (m[2] === "J") {
        this.rows[this.y] = (this.rows[this.y] ?? []).slice(0, this.x);
        this.rows.length = this.y + 1;
      } else if (m[0] === "\r") this.x = 0;
      else if (m[0] === "\n") this.y++;
      else {
        if (this.x === this.cols) {
          this.x = 0;
          this.y++;
        }
        (this.rows[this.y] ??= [])[this.x++] = m[0];
      }
    }
  };
  text = () => this.rows.map((r) => Array.from(r, (c) => c ?? " ").join("").trimEnd()).join("\n");
}

function type(cols = 80) {
  const screen = new Screen(cols);
  const ran: string[] = [];
  const ed = new LineEditor({ write: screen.write, prompt: () => "\x1b[31m$\x1b[0m ", run: async (t) => void ran.push(t), complete: async (w) => ["bread.txt", "breeze.txt"].filter((f) => f.startsWith(w)) });
  ed.resize(cols);
  ed.begin();
  return { screen, ran, ed, settle: () => new Promise((r) => setTimeout(r)) };
}

describe("a line in a terminal", () => {
  it("can be changed in the middle, and is run as it stands", async () => {
    const { ed, screen, ran, settle } = type();
    ed.input("ecxo hi");
    ed.input("\x1b[D\x1b[D\x1b[D\x1b[D\x1b[D");
    ed.input("\x1b[3~h");
    expect(screen.text()).toBe("$ echo hi");
    expect(screen.x).toBe(5);
    ed.input("\x05 there\x17you\r");
    await settle();
    expect(ran).toEqual(["echo hi you"]);
  });

  it("stays right when it is longer than the window", () => {
    const { ed, screen } = type(10);
    for (const c of "abcdefghijklmnopq") ed.input(c);
    expect(screen.text()).toBe("$ abcdefgh\nijklmnopq");
    ed.input("\x01");
    expect([screen.x, screen.y]).toEqual([2, 0]);
    ed.input("X");
    expect(screen.text().trimEnd()).toBe("$ Xabcdefg\nhijklmnopq");
    ed.input("\x05Y");
    expect(screen.text()).toBe("$ Xabcdefg\nhijklmnopq\nY");
    ed.input("\x15");
    expect(screen.text().trimEnd()).toBe("$");
  });

  it("brings back what was typed before, and what was begun", async () => {
    const { ed, screen, settle, ran } = type();
    ed.input("one\rtwo\r");
    await settle();
    await settle();
    ed.input("thr\x1b[A\x1b[A");
    expect(screen.text().split("\n").at(-1)).toBe("$ one");
    ed.input("\x1b[B\x1b[B");
    expect(screen.text().split("\n").at(-1)).toBe("$ thr");
    expect(ran).toEqual(["one", "two"]);
  });

  it("finishes what can only be one thing, and shows the choice on the second Tab", async () => {
    const { ed, screen, settle } = type();
    ed.input("cat b\t");
    await settle();
    expect(screen.text()).toBe("$ cat bre");
    ed.input("\t");
    await settle();
    expect(screen.text()).toContain("bread.txt  breeze.txt");
    ed.input("a\t");
    await settle();
    expect(screen.text().split("\n").at(-1)).toBe("$ cat bread.txt");
  });
});

describe("the terminals of a project", () => {
  const session = () => {
    let end!: (n: number) => void;
    const s = { typed: "", killed: false, write: (d: string) => void (s.typed += d), resize() {}, kill: () => void (s.killed = true), exit: new Promise<number>((r) => (end = r)), end: () => end(0) };
    return s;
  };

  it("have a shell each, and one that has ended starts again on Enter", async () => {
    const made: ReturnType<typeof session>[] = [];
    const t = new Terminals();
    const size = { cols: 80, rows: 24 };
    const [first] = t.get().rows;
    await t.start(first.id, 80, 24);
    expect(made).toHaveLength(0);
    t.connect(async () => (made.push(session()), made.at(-1) as ShellSession));
    await t.start(first.id, 80, 24);
    const second = t.add();
    await t.start(second, 80, 24);
    t.input(second, "ls\r", size);
    expect(made.map((s) => s.typed)).toEqual(["", "ls\r"]);
    made[0].end();
    await Promise.resolve().then(() => {});
    expect(t.get().rows[0].state).toBe("off");
    t.input(first.id, "x", size);
    expect(made).toHaveLength(2);
    t.input(first.id, "\r", size);
    await Promise.resolve();
    expect(made).toHaveLength(3);
    t.close(second);
    expect(made[1].killed).toBe(true);
    t.reset();
    expect(made[2].killed).toBe(true);
    expect(t.get()).toMatchObject({ place: "waiting", rows: [{ name: "Terminal 1", state: "off" }] });
  });

  it("tell the shell the size that came while it was starting", async () => {
    const t = new Terminals();
    let up!: (s: ShellSession) => void;
    t.connect(() => new Promise((r) => (up = r)));
    const id = t.get().rows[0].id;
    const started = t.start(id, 80, 24);
    t.resize(id, 92, 30);
    const sizes: number[][] = [];
    up({ write() {}, kill() {}, resize: (c, r) => void sizes.push([c, r]), exit: new Promise(() => {}) });
    await started;
    expect(sizes).toEqual([[92, 30]]);
  });

  it("say so when there is nowhere for a shell to run", async () => {
    const t = new Terminals();
    t.connect(async () => null);
    await t.start(t.get().rows[0].id, 80, 24);
    expect(t.get().place).toBe("none");
  });
});
