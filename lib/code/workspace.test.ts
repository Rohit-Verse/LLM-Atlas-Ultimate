import { describe, expect, it, vi } from "vitest";
import { createBrowserWorkspace, createMemoryWorkspace, type Workspace } from "./workspace";

/** A runtime that comes up when told to, and can run commands. */
function later() {
  let up!: () => void;
  let fail!: (e: Error) => void;
  const inner = createMemoryWorkspace({});
  const runtime: Workspace = Object.assign(Object.create(inner), inner, {
    kind: "webcontainer" as const,
    listFiles: () => inner.listFiles(),
    readFile: (p: string) => inner.readFile(p),
    readRaw: (p: string) => inner.readRaw(p),
    exists: (p: string) => inner.exists(p),
    writeFile: (p: string, c: string) => inner.writeFile(p, c),
    deleteFile: (p: string) => inner.deleteFile(p),
    reset: async (f: Record<string, string>) => {
      await new Promise((r) => setTimeout(r, 5));
      await inner.reset(f);
    },
    exec: async (command: string) => ({ code: 0, output: `ran ${command}` }),
  });
  const booting = new Promise<Workspace>((resolve, reject) => {
    up = () => resolve(runtime);
    fail = reject;
  });
  return { boot: () => booting, up, fail, inner };
}

describe("the browser workspace", () => {
  it("reads and writes files before Node is up, and moves them across when it is", async () => {
    const node = later();
    const ws = createBrowserWorkspace(node.boot);
    await ws.reset({ "a.js": "1" });
    await ws.writeFile("b.js", "2");
    expect(await ws.readFile("b.js")).toBe("2");
    expect(ws.runtime).toBe("starting");

    const ran = ws.exec("npm test");
    node.up();
    expect(await ran).toMatchObject({ code: 0, output: "ran npm test" });
    expect(ws.runtime).toBe("ready");
    expect((await node.inner.listFiles()).map((f) => f.path)).toEqual(["a.js", "b.js"]);
  });

  it("keeps what is written while the files are being copied", async () => {
    const node = later();
    const ws = createBrowserWorkspace(node.boot);
    await ws.reset({ "a.js": "1", "old.js": "x" });
    node.up();
    await new Promise((r) => setTimeout(r, 1));
    await ws.writeFile("a.js", "newer");
    await ws.deleteFile("old.js");
    await ws.exec("true");
    expect(await node.inner.readFile("a.js")).toBe("newer");
    expect(await ws.exists("old.js")).toBe(false);
  });

  it("starts the copy over when another project is mounted meanwhile", async () => {
    const node = later();
    const ws = createBrowserWorkspace(node.boot);
    await ws.reset({ "first.js": "1" });
    node.up();
    await new Promise((r) => setTimeout(r, 1));
    await ws.reset({ "second.js": "2" });
    await ws.exec("true");
    expect((await node.inner.listFiles()).map((f) => f.path)).toEqual(["second.js"]);
  });

  it("tells a command there is no Node once the wait is over, and still takes one that comes late", async () => {
    const node = later();
    const ws = createBrowserWorkspace(node.boot, 10);
    const seen: string[] = [];
    ws.onRuntime((s) => seen.push(s));
    expect(await ws.exec("node -v")).toMatchObject({ code: 127 });
    expect(ws.kind).toBe("memory");
    node.up();
    await vi.waitFor(() => expect(ws.runtime).toBe("ready"));
    expect(await ws.exec("node -v")).toMatchObject({ code: 0 });
    expect(seen).toEqual(["failed", "ready"]);
  });

  it("lets a waiting command go when it is stopped", async () => {
    const ws = createBrowserWorkspace(later().boot);
    const ran = ws.exec("sleep 100");
    await Promise.resolve();
    ws.killActive();
    expect(await ran).toMatchObject({ code: 130 });
    expect(ws.runtime).toBe("starting");
  });

  it("carries on with files when Node cannot start at all", async () => {
    const node = later();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ws = createBrowserWorkspace(node.boot);
    node.fail(new Error("blocked"));
    expect(await ws.exec("ls")).toMatchObject({ code: 127 });
    await ws.writeFile("a.txt", "still here");
    expect(await ws.readFile("a.txt")).toBe("still here");
  });
});
