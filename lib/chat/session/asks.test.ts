import { beforeEach, describe, expect, it } from "vitest";
import type { PendingApproval } from "@/lib/mcp/approval";
import { answerApproval, answerAsk, ask, useAsksStore, type Ask } from "./asks";

const open = (chat = "c1") => useAsksStore.getState().waiting[chat] ?? [];
const first = <K extends Ask["kind"]>(kind: K, chat = "c1") => {
  const a = open(chat)[0];
  if (a?.kind !== kind) throw new Error(`expected a ${kind}, found ${a?.kind ?? "nothing"}`);
  return a as Extract<Ask, { kind: K }>;
};
const call = (toolName: string): PendingApproval => ({
  toolName,
  connectorId: "gmail",
  connectorName: "Gmail",
  tool: toolName,
  description: "",
  args: "{}",
});

beforeEach(() => useAsksStore.setState({ waiting: {} }));

describe("asks", () => {
  it("waits for the person and gives the run their answer", async () => {
    const answer = ask("c1", { kind: "question", question: "Which one?", options: ["A", "B"] });
    expect(open()).toMatchObject([{ kind: "question", question: "Which one?", options: ["A", "B"] }]);
    answerAsk("c1", first("question"), "B");
    expect(await answer).toBe("B");
    expect(useAsksStore.getState().waiting).toEqual({});
  });

  it("keeps each conversation's questions to itself", async () => {
    const mine = ask("c1", { kind: "question", question: "Mine?" });
    void ask("c2", { kind: "question", question: "Theirs?" });
    answerAsk("c1", first("question"), "yes");
    expect(await mine).toBe("yes");
    expect(open("c2")).toHaveLength(1);
  });

  it("lines requests up and answers them one at a time", async () => {
    const one = ask("c1", { kind: "approval", pending: call("send") });
    const two = ask("c1", { kind: "approval", pending: call("send") });
    answerApproval("c1", first("approval"), true);
    expect(await one).toBe(true);
    expect(open()).toHaveLength(1);
    answerApproval("c1", first("approval"), false);
    expect(await two).toBe(false);
  });

  it("gives a remembered answer to the same tool further back, and to no other", async () => {
    const send = ask("c1", { kind: "approval", pending: call("send") });
    const read = ask("c1", { kind: "approval", pending: call("read") });
    const again = ask("c1", { kind: "approval", pending: call("send") });
    answerApproval("c1", first("approval"), true, true);
    expect(await Promise.all([send, again])).toEqual([true, true]);
    expect(open()).toMatchObject([{ pending: { toolName: "read" } }]);
    answerApproval("c1", first("approval"), false);
    expect(await read).toBe(false);
  });

  it("answers for the person when the run is stopped", async () => {
    const stop = new AbortController();
    const all = Promise.all([
      ask("c1", { kind: "question", question: "?" }, stop.signal),
      ask("c1", { kind: "plan", plan: "1. Do it" }, stop.signal),
      ask("c1", { kind: "approval", pending: call("send") }, stop.signal),
    ]);
    stop.abort();
    expect(await all).toEqual(["", { approved: false }, false]);
    expect(open()).toEqual([]);
    expect(await ask("c1", { kind: "question", question: "Too late?" }, stop.signal)).toBe("");
    expect(open()).toEqual([]);
  });
});
