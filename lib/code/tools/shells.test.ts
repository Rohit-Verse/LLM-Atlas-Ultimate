import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryWorkspace } from "../workspace";
import { ShellManager } from "./shells";

// Commands that behave in ways a plain "run and wait" got wrong. Timers are
// faked, so a two-minute timeout takes no time.

function harness() {
  const ws = createMemoryWorkspace({});
  const procs: { cmd: string; say: (s: string) => void; exit: (n: number) => void; killed: boolean }[] = [];
  ws.spawn = async (cmd, onChunk) => {
    let exit: (n: number) => void = () => {};
    const p = { cmd, say: onChunk, exit: (n: number) => exit(n), killed: false };
    procs.push(p);
    return {
      exit: new Promise<number>((r) => (exit = r)),
      kill: () => void (p.killed = true),
    };
  };
  return { shells: new ShellManager(() => ws), procs };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("ShellManager.run", () => {
  it("returns the output and code of a command that ends", async () => {
    const h = harness();
    const done = h.shells.run("node a.js", { timeoutMs: 5_000 });
    await vi.advanceTimersByTimeAsync(10);
    h.procs[0].say("hello\n");
    h.procs[0].exit(0);
    await vi.advanceTimersByTimeAsync(10);
    expect(await done).toMatchObject({ code: 0, output: "hello\n" });
    expect(h.shells.list()).toEqual([]);
  });

  it("moves a slow command to the background instead of killing it", async () => {
    const h = harness();
    const done = h.shells.run("npm run build", { timeoutMs: 1_000 });
    await vi.advanceTimersByTimeAsync(1_500);
    const r = await done;
    expect(r.moved).toBe("timeout");
    expect(h.procs[0].killed).toBe(false);
    h.procs[0].say("built\n");
    h.procs[0].exit(0);
    await vi.advanceTimersByTimeAsync(10);
    expect(h.shells.read(r.info.id)).toMatchObject({ output: "built\n", info: { status: "exited", exitCode: 0 } });
  });

  it("lets go of a server once it is up and quiet", async () => {
    const h = harness();
    const done = h.shells.run("node server.js", { timeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(100);
    h.shells.portOpened(3000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await done).toMatchObject({ moved: "server", info: { ports: [3000] } });
    h.shells.portClosed(3000);
    expect(h.shells.list()[0].ports).toBeUndefined();
  });

  it("stops at a question nobody can answer, and reports it", async () => {
    const h = harness();
    const done = h.shells.run("npm create vite", { timeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(10);
    h.procs[0].say("Ok to proceed? (y) ");
    await vi.advanceTimersByTimeAsync(9_000);
    expect((await done).question).toContain("Ok to proceed?");
    expect(h.procs[0].killed).toBe(true);
  });

  it("returns at once when the user stops it, though the process hangs on", async () => {
    const h = harness();
    const done = h.shells.run("node loop.js", { timeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(10);
    h.shells.interrupt();
    expect(await done).toMatchObject({ interrupted: true });
    expect(h.procs[0].killed).toBe(true);
  });

  it("carries on without it when the user moves it to the background", async () => {
    const h = harness();
    const done = h.shells.run("npm install", { timeoutMs: 60_000 });
    await vi.advanceTimersByTimeAsync(10);
    expect(h.shells.moveToBackground()).toBe(true);
    expect((await done).moved).toBe("user");
    expect(h.shells.list()).toHaveLength(1);
  });

  it("waits for a line, and searches everything printed", async () => {
    const h = harness();
    const info = await h.shells.start("npm run dev");
    h.procs[0].say("booting\n");
    h.shells.read(info.id);
    const waited = h.shells.waitFor(info.id, 30_000, /ready/);
    await vi.advanceTimersByTimeAsync(300);
    h.procs[0].say("ready in 200ms\n");
    await vi.advanceTimersByTimeAsync(300);
    await waited;
    expect(h.shells.read(info.id, /boot/)?.output).toBe("booting");
    expect(h.shells.read(info.id)?.output).toBe("ready in 200ms\n");
  });
});
