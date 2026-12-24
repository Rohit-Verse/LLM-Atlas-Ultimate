import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerRequest, WorkerResponse } from "./worker/protocol";

/** A worker that says what the test tells it to. */
class FakeWorker {
  static all: FakeWorker[] = [];
  sent: WorkerRequest[] = [];
  gone = false;
  private listeners = new Map<string, Set<(e: unknown) => void>>();
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(m: WorkerRequest) {
    this.sent.push(m);
  }
  terminate() {
    this.gone = true;
  }
  addEventListener(type: string, f: (e: unknown) => void) {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(f));
  }
  removeEventListener(type: string, f: (e: unknown) => void) {
    this.listeners.get(type)?.delete(f);
  }
  say(m: Partial<WorkerResponse>) {
    const runId = this.sent.at(-1)!.runId;
    for (const f of [...(this.listeners.get("message") ?? [])]) f({ data: { runId, output: "", files: [], skippedNote: "", installed: [], ...m } });
  }
}

let runtime: typeof import("./runtime");
beforeEach(async () => {
  FakeWorker.all = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.resetModules();
  runtime = await import("./runtime");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the Python of a chat", () => {
  it("is the same one in every turn, so what was loaded is still there", async () => {
    expect(await runtime.pythonFor("a")).toBe(await runtime.pythonFor("a"));
    expect(await runtime.pythonFor("b")).not.toBe(await runtime.pythonFor("a"));
  });

  it("gives way when a third chat needs one", async () => {
    const a = await runtime.pythonFor("a");
    a.warm!();
    (await runtime.pythonFor("b")).warm!();
    await runtime.pythonFor("a");
    await runtime.pythonFor("c");
    // The one not used for longest: b, not a.
    expect(FakeWorker.all.map((w) => w.gone)).toEqual([false, true]);
  });
});

describe("several chats at work at once", () => {
  it("never stops one that is working, and makes room once it is done", async () => {
    const a = await runtime.pythonFor("a");
    const inA = a.runPython("x", []);
    const [b, c] = [await runtime.pythonFor("b"), await runtime.pythonFor("c")];
    const inB = b.runPython("x", []);
    const inC = c.runPython("x", []);
    expect(FakeWorker.all.map((w) => w.gone)).toEqual([false, false, false]);
    for (const w of FakeWorker.all) w.say({ type: "done", output: "ok" });
    expect((await Promise.all([inA, inB, inC])).map((r) => r.output)).toEqual(["ok", "ok", "ok"]);
    expect(FakeWorker.all.map((w) => w.gone)).toEqual([true, false, false]);
  });

  it("counts one again that is used after it had made room", async () => {
    const a = await runtime.pythonFor("a");
    await runtime.pythonFor("b");
    const c = await runtime.pythonFor("c");
    c.warm!();
    const run = a.runPython("x", []);
    FakeWorker.all.at(-1)!.say({ type: "done" });
    await run;
    expect(await runtime.pythonFor("a")).toBe(a);
  });

  it("goes with its chat, and says so to a script that was running", async () => {
    const a = await runtime.pythonFor("a");
    const run = a.runPython("x", []);
    runtime.forgetPython("a");
    expect(FakeWorker.all[0].gone).toBe(true);
    expect((await run).error).toContain("closed");
    expect(await runtime.pythonFor("a")).not.toBe(a);
  });
});

describe("a run in the worker", () => {
  const go = async () => {
    const python = await runtime.pythonFor("a");
    const ctrl = new AbortController();
    const chunks: string[] = [];
    const run = (code = "x") => python.runPython(code, [], { signal: ctrl.signal, onChunk: (t) => chunks.push(t) });
    return { python, ctrl, chunks, run };
  };

  it("passes on what is printed, and the result", async () => {
    const { run, chunks } = await go();
    const result = run();
    FakeWorker.all[0].say({ type: "ready" });
    FakeWorker.all[0].say({ type: "chunk", text: "1\n" });
    FakeWorker.all[0].say({ type: "chunk", text: "late", runId: "another" });
    FakeWorker.all[0].say({ type: "done", output: "1\n" });
    expect(await result).toMatchObject({ output: "1\n", skippedNote: "" });
    expect(chunks).toEqual(["1\n"]);
  });

  it("is loaded ahead of time only once", async () => {
    const { python, run } = await go();
    python.warm!();
    python.warm!();
    const result = run();
    FakeWorker.all[0].say({ type: "done" });
    await result;
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0].sent.map((m) => m.type)).toEqual(["boot", "run"]);
  });

  it("ends at once when it is stopped, and the next one is told what is gone", async () => {
    const { run, ctrl, python } = await go();
    const result = run();
    ctrl.abort();
    await expect(result).rejects.toThrow("Aborted");
    expect(FakeWorker.all[0].gone).toBe(true);
    const next = python.runPython("y", []);
    FakeWorker.all[1].say({ type: "done" });
    expect((await next).skippedNote).toContain("interpreter was restarted");
  });

  it("says that variables are gone when the page was loaded again", async () => {
    const { run } = await go();
    const first = run("df.head()");
    FakeWorker.all[0].say({ type: "done", error: "NameError: name 'df' is not defined" });
    expect((await first).skippedNote).toContain("since the page was opened");
    const second = run("df.head()");
    FakeWorker.all[0].say({ type: "done", error: "NameError: name 'df' is not defined" });
    expect((await second).skippedNote).toBe("");
  });

  it("is given up when Python does not load, or a script never ends", async () => {
    vi.useFakeTimers();
    const { run } = await go();
    const loading = run();
    await vi.advanceTimersByTimeAsync(121_000);
    expect((await loading).error).toContain("did not load in time");
    const running = run("while True: pass");
    FakeWorker.all[1].say({ type: "ready" });
    await vi.advanceTimersByTimeAsync(121_000);
    await vi.advanceTimersByTimeAsync(180_000);
    expect((await running).error).toContain("ran for five minutes");
    expect(FakeWorker.all.every((w) => w.gone)).toBe(true);
  });
});
