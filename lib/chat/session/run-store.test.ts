import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY_RUN_METERS, isRunning, stopRun, useChatRunStore, waitForRunEnd } from "./run-store";

const runs = () => useChatRunStore.getState();
const from = (c: AbortController) => ({ abort: c, id: "c1" });

beforeEach(() => {
  for (const id of Object.keys(runs().running)) stopRun(id);
  useChatRunStore.setState({ running: {}, meters: {}, clocks: {}, progress: {} });
});

describe("a conversation that is answering", () => {
  it("counts as running from the moment something is asked, before there is a reply", () => {
    const { abort } = from(new AbortController());
    runs().begin("c1", "", abort, EMPTY_RUN_METERS);
    expect(isRunning("c1")).toBe(true);
    expect(runs().running.c1).toBe("");
    runs().write("c1", "reply", abort, EMPTY_RUN_METERS);
    expect(runs().running.c1).toBe("reply");
    runs().end("c1", abort);
    expect(isRunning("c1")).toBe(false);
  });

  it("does not take a reply from a run that has been replaced", () => {
    const old = new AbortController();
    const now = new AbortController();
    runs().begin("c1", "", old, EMPTY_RUN_METERS);
    runs().begin("c1", "new", now, EMPTY_RUN_METERS);
    runs().write("c1", "late", old, EMPTY_RUN_METERS);
    expect(runs().running.c1).toBe("new");
    runs().end("c1", old);
    expect(isRunning("c1")).toBe(true);
  });

  it("can be stopped while it is still being got ready", async () => {
    const ctrl = new AbortController();
    runs().begin("c1", "", ctrl, EMPTY_RUN_METERS);
    const ended = waitForRunEnd("c1");
    stopRun("c1");
    expect(ctrl.signal.aborted).toBe(true);
    runs().end("c1", ctrl);
    await ended;
  });
});
