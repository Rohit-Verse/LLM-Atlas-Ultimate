import { describe, expect, it } from "vitest";
import type { WireEvent } from "@/lib/agent-core/loop";
import { mightHoldMemory, parseProposals, proposeMemories } from "./memory-proposals";

describe("mightHoldMemory", () => {
  it("looks only at messages that say something about the user", () => {
    expect(mightHoldMemory("I'm on a Mac and I prefer short answers")).toBe(true);
    expect(mightHoldMemory("We deploy everything to Fly.io")).toBe(true);
    expect(mightHoldMemory("Explain how TCP congestion control works")).toBe(false);
    expect(mightHoldMemory("hi me")).toBe(false);
  });
});

describe("parseProposals", () => {
  it("reads a fenced array and keeps at most three", () => {
    const raw = '```json\n["Uses a Mac", "Prefers short answers", "Works in Go", "Lives online"]\n```';
    expect(parseProposals(raw, [])).toEqual(["Uses a Mac", "Prefers short answers", "Works in Go"]);
  });

  it("drops what is already remembered, duplicates and junk", () => {
    const raw = '["Prefers TypeScript", "prefers typescript!", "", 42, "' + "x".repeat(200) + '"]';
    expect(parseProposals(raw, [])).toEqual(["Prefers TypeScript"]);
    expect(parseProposals('["Prefers TypeScript over JavaScript"]', ["Prefers TypeScript"])).toEqual([]);
  });

  it("returns nothing for prose or an empty array", () => {
    expect(parseProposals("Nothing worth remembering.", [])).toEqual([]);
    expect(parseProposals("<think>hmm [x]</think>[]", [])).toEqual([]);
  });
});

describe("proposeMemories", () => {
  const post = (events: WireEvent[]) => () =>
    (async function* () {
      for (const e of events) yield e;
    })();

  it("skips the request entirely when the message says nothing about the user", async () => {
    let called = false;
    const out = await proposeMemories(
      () => {
        called = true;
        return post([])();
      },
      "m",
      "What is 2 + 2?",
      "4",
      [],
    );
    expect(out).toEqual([]);
    expect(called).toBe(false);
  });

  it("returns the parsed facts, and nothing on an error", async () => {
    expect(
      await proposeMemories(post([{ type: "delta", text: '["Uses Vim"]' }]), "m", "I use Vim for everything", "", []),
    ).toEqual(["Uses Vim"]);
    expect(
      await proposeMemories(post([{ type: "error", message: "x" }]), "m", "I use Vim for everything", "", []),
    ).toEqual([]);
  });
});
