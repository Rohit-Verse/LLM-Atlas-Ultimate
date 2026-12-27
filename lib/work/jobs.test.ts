import { beforeEach, describe, expect, it } from "vitest";
import { forgetJobs, jobsOf, orStopped, startJob, stopJob, useJobsStore } from "./jobs";

const jobs = () => jobsOf("c")(useJobsStore.getState());

describe("work beside an answer", () => {
  beforeEach(() => forgetJobs("c"));

  it("is stopped alone, and the rest goes on", async () => {
    const all = new AbortController();
    const a = startJob("c", { kind: "helper", title: "A" }, all.signal);
    const b = startJob("c", { kind: "helper", title: "B" }, all.signal);
    const waiting = orStopped(a.signal, new Promise(() => {}));
    stopJob(jobs()[0].id);
    await expect(waiting).rejects.toThrow("Aborted");
    expect([a.stopped(), a.signal.aborted, b.signal.aborted]).toEqual([true, true, false]);
    a.end("done", "too late");
    expect(jobs().map((j) => j.state)).toEqual(["stopped", "running"]);
    expect(jobs()[0].output).toBeUndefined();
  });

  it("ends with the answer it belongs to, and that is not somebody stopping it", () => {
    const all = new AbortController();
    const a = startJob("c", { kind: "script", title: "A" }, all.signal);
    all.abort();
    expect(a.signal.aborted).toBe(true);
    expect(a.stopped()).toBe(false);
    expect(jobs()[0].state).toBe("stopped");
  });

  it("keeps what was printed, and only the last of them", () => {
    const go = new AbortController().signal;
    const first = startJob("c", { kind: "script", title: "long" }, go);
    for (let i = 0; i < 30; i++) startJob("c", { kind: "script", title: `s${i}` }, go).end("done");
    first.print("a");
    first.print("b");
    expect(jobs()).toHaveLength(20);
    expect(jobs()[0]).toMatchObject({ title: "long", state: "running", output: "ab" });
  });
});
