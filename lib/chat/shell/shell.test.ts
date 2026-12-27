import { beforeEach, describe, expect, it } from "vitest";
import type { ExecFile, ExecRuntime } from "@/lib/chat/exec/runtime";
import type { ChatFile } from "@/lib/chat/files/chat-files";
import { openChatShell, type ChatShellPorts } from "./shell";

/** A chat's files, and what a terminal on them shows. */
let files: Map<string, { at: number; file: ExecFile }>;
let clock = 0;
let ran: { code: string; mount: string[] }[];
let changed = 0;
const put = (path: string, text: string) => files.set(path, { at: ++clock, file: { path, text } });
const said = (path: string) => files.get(path)?.file.text;

const python: ExecRuntime = {
  kind: "pyodide",
  async runPython(code, mount, o) {
    ran.push({ code, mount: mount.map((f) => f.path) });
    o?.onChunk?.("42\n");
    return { output: "42\n", files: [{ path: "out.csv", text: "a,b\n" }], skippedNote: "", installed: [] };
  },
  dispose() {},
};

async function open() {
  let screen = "";
  const ports: ChatShellPorts = {
    list: async () => [...files].map(([path, f]): ChatFile => ({ path, at: f.at, kept: "text", read: async () => f.file })),
    keep: async (f) => {
      if (f.path.endsWith(".big")) throw new Error("there is no room for it");
      files.set(f.path, { at: ++clock, file: f });
    },
    remove: async (p) => void files.delete(p),
    python: async () => python,
    onChanged: () => changed++,
  };
  const shell = await openChatShell(ports, (d) => (screen += d), { cols: 200 });
  const prompts = () => screen.split("\x1b[0m $ ").length;
  return {
    /** Type a command and wait for the next prompt. Returns what it printed. */
    async run(line: string) {
      const from = screen.length;
      const before = prompts();
      for (const c of line) shell.write(c);
      const typed = prompts();
      shell.write("\r");
      await expect.poll(() => prompts() > typed || /\r\n> $/.test(screen), { timeout: 10_000 }).toBe(true);
      expect(typed).toBe(before);
      // eslint-disable-next-line no-control-regex
      return screen.slice(from).replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, "").split("\n").slice(1, -1).join("\n");
    },
    shell,
    screen: () => screen,
  };
}

beforeEach(() => {
  files = new Map();
  ran = [];
  changed = 0;
});

describe("Chat's terminal", { timeout: 30_000 }, () => {
  it("has the files of the chat, and keeps what a command changes", async () => {
    put("index.html", "<h1>Bakery</h1>");
    put("data/sales.csv", "a\nb\nc\n");
    const t = await open();
    expect(await t.run("ls")).toBe("data\nindex.html");
    expect(await t.run("wc -l < data/sales.csv")).toMatch(/3/);
    await t.run("sed -i 's/Bakery/Bread/' index.html && head -1 data/sales.csv > first.txt");
    expect(said("index.html")).toBe("<h1>Bread</h1>");
    expect(said("first.txt")).toBe("a\n");
    await t.run("rm data/sales.csv");
    expect(files.has("data/sales.csv")).toBe(false);
    expect(changed).toBe(2);
    // Looking changes nothing.
    await t.run("cat index.html");
    expect(changed).toBe(2);
  });

  it("sees what Atlas changed in between", async () => {
    put("a.txt", "one\n");
    const t = await open();
    put("a.txt", "two\n");
    put("b.txt", "new\n");
    expect(await t.run("cat a.txt b.txt")).toBe("two\nnew");
    files.delete("a.txt");
    expect(await t.run("ls")).toBe("b.txt");
  });

  it("remembers the folder and the variables, and goes on with an unfinished command", async () => {
    const t = await open();
    await t.run("mkdir -p sub; cd sub; WHO=me");
    expect(await t.run("echo $WHO; pwd")).toBe("me\n/home/atlas/sub");
    await t.run("echo 'one");
    expect(t.screen()).toMatch(/\r\n> $/);
    expect(await t.run("two'")).toBe("one\ntwo");
    await t.run("cat > list.txt <<END");
    await t.run("bread");
    await t.run("END");
    expect(said("sub/list.txt")).toBe("bread\n");
    expect(await t.run("nothing-like-it")).toMatch(/command not found/);
  });

  it("runs a script with the chat's Python, and keeps what it writes", async () => {
    put("tools/count.py", "import pandas\nprint(6 * 7)\n");
    put("helper.py", "X = 1\n");
    const t = await open();
    expect(await t.run("python tools/count.py --all")).toBe("42");
    expect(ran[0].mount.sort()).toEqual(["helper.py", "tools/count.py"]);
    expect(ran[0].code).toContain('_s.argv = ["tools/count.py","--all"]');
    expect(ran[0].code).toContain("import pandas");
    expect(said("out.csv")).toBe("a,b\n");
    expect(await t.run("python -c 'print(42)' | sed 's/4/5/'")).toBe("52");
    expect(await t.run("python missing.py")).toMatch(/No such file/);
  });

  it("says when something could not be kept", async () => {
    const t = await open();
    expect(await t.run("echo x > film.big")).toMatch(/film\.big is only in this terminal: there is no room/);
  });

  it("finishes names with Tab, and stops with Ctrl+C", async () => {
    put("a long name.txt", "yes\n");
    const t = await open();
    t.shell.write("cat a\t");
    await expect.poll(t.screen).toContain("a\\ long\\ name.txt ");
    expect(await t.run("")).toBe("yes");
    t.shell.write("while true; do sleep 0.01; done\r");
    await new Promise((r) => setTimeout(r, 100));
    const before = t.screen().length;
    t.shell.write("\x03");
    await expect.poll(() => t.screen().slice(before)).toMatch(/\^C[\s\S]*\$ $/);
  });
});
