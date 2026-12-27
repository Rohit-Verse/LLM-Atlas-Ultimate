import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import { makeModel, makeSnapshot } from "@/lib/catalog/__fixtures__/snapshots";
import { installSnapshot, resetSnapshot } from "@/lib/catalog/snapshot";
import type { CouncilAnswer } from "@/lib/chat/types";
import { councilPrompt, hearCouncil, heard } from "./council";

beforeEach(() => installSnapshot(makeSnapshot([makeModel({ id: "a", name: "Ada" }), makeModel({ id: "b", name: "Bo" })])));
afterEach(() => resetSnapshot());

const say = (text: string): WireEvent => ({ type: "delta", text });
const silent = (signal: AbortSignal) => new Promise<never>((_, no) => (signal.aborted ? no(new Error("aborted")) : signal.addEventListener("abort", () => no(new Error("aborted")), { once: true })));

/** Says nothing until it is cut off. */
async function* mute(signal: AbortSignal): AsyncGenerator<WireEvent> {
  yield await silent(signal);
}

function hear(answer: Record<string, (signal: AbortSignal) => AsyncIterable<WireEvent>>, seats: string[], reserves: string[] = [], waits = {}) {
  const seen: CouncilAnswer[][] = [];
  const run = new AbortController();
  return {
    seen,
    run,
    over: hearCouncil({ seats, reserves, signal: run.signal, onChange: (a) => seen.push(a), waits, ask: async (m, signal) => answer[m](signal) }),
  };
}
const says = (text: string) =>
  async function* () {
    yield say(text);
  };

describe("hearCouncil", () => {
  it("hears everybody at once, and keeps who said what", async () => {
    const h = hear({ a: says("Yes."), b: says("No.") }, ["a", "b"]);
    expect(await h.over).toEqual([
      { model: "a", text: "Yes.", state: "done" },
      { model: "b", text: "No.", state: "done" },
    ]);
    expect(h.seen[0].every((a) => a.state === "writing")).toBe(true);
  });

  it("asks another one in the place of one that fails or stays silent", async () => {
    const h = hear(
      {
        a: async function* () {
          yield { type: "error", message: "busy" };
        },
        b: mute,
        c: says("I can."),
        d: says("So can I."),
      },
      ["a", "b"],
      ["c", "d"],
      { firstWord: 30 },
    );
    expect((await h.over).map((x) => x.text).sort()).toEqual(["I can.", "So can I."]);
  });

  it("does not wait for the last one for ever", async () => {
    const slow = async function* (signal: AbortSignal) {
      yield say("I am still ");
      await silent(signal);
    };
    const got = await hear({ a: says("Yes."), b: says("No."), c: slow }, ["a", "b", "c"], [], { lastOne: 30 }).over;
    expect(got.map((x) => x.state)).toEqual(["done", "done", "failed"]);
    expect(heard(got)).toHaveLength(2);
  });

  it("ends when it is stopped", async () => {
    const h = hear({ a: mute, b: mute }, ["a", "b"], ["a"]);
    h.run.abort();
    expect(heard(await h.over)).toEqual([]);
  });
});

it("names who said what for the one who writes the answer, and leaves out who did not", () => {
  const prompt = councilPrompt(
    [
      { model: "a", text: "Yes.", state: "done" },
      { model: "b", text: "Half a", state: "failed" },
    ],
    (id) => (id === "a" ? "Ada" : "Bo"),
  );
  expect(prompt).toContain("### Ada\nYes.");
  expect(prompt).not.toContain("Half a");
});
