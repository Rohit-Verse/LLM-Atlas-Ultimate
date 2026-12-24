import { describe, it, expect } from "vitest";
import {
  PROSE_FALLBACK_INSTRUCTION,
  shouldFallBackToProse,
  UNRETRYABLE,
} from "./prose-fallback";

/**
 * The measurement this module exists for.
 *
 * `nvidia/nemotron-3-ultra-550b-a55b` wrote 48,992 characters of a NASA landing
 * page when asked in prose, and emitted zero tool calls when asked to write the
 * same file through `workspace create` — three runs through Atlas and two direct
 * probes at 311 s each, one with `tool_choice` pinned to the function. Build
 * mode had exactly one channel for producing a file, and it was the one this
 * model could not use.
 */

describe("shouldFallBackToProse", () => {
  it("fires on the measured failure: stalled, nothing written", () => {
    expect(shouldFallBackToProse({ stalled: true, content: "", filesWritten: 0 })).toBe(true);
  });

  it("fires on an empty answer even without a stall", () => {
    expect(shouldFallBackToProse({ content: "   " })).toBe(true);
  });

  // Retrying a round that already wrote something would duplicate work the user
  // has paid for, and leave two versions of a half-built page.
  it("does not fire once anything reached the workspace", () => {
    expect(shouldFallBackToProse({ stalled: true, filesWritten: 1 })).toBe(false);
  });

  // The bug that made the first version of this dead code: every build opens by
  // calling `tasks` to write its plan, so refusing on "any tool call succeeded"
  // was true on round one of every real build and the fallback never fired.
  it("still fires when the plan tool succeeded but no file was written", () => {
    expect(shouldFallBackToProse({ stalled: true, filesWritten: 0 })).toBe(true);
  });

  it("does not fire on an ordinary answer", () => {
    expect(shouldFallBackToProse({ content: "Here is the page." })).toBe(false);
  });
});

describe("the instruction", () => {
  // Each of these is a way the retry was seen to fail, or would fail silently.
  it("asks for the path, the whole file, and no tool talk", () => {
    expect(PROSE_FALLBACK_INSTRUCTION).toContain('path="index.html"');
    expect(PROSE_FALLBACK_INSTRUCTION).toContain("entire contents");
    expect(PROSE_FALLBACK_INSTRUCTION).toContain("no tools available");
  });
});

/**
 * The failure the provider actually reported.
 *
 * Once mid-stream error frames stopped being swallowed, the blank bubble turned
 * out to be NVIDIA's own gateway saying `Upstream idle timeout exceeded` — its
 * backend giving up while the 550B composed a large tool-call argument. Nothing
 * on this side can wait that out, so the retry has to cover an errored round and
 * not only a silent one.
 */
describe("falling back after a provider error", () => {
  it("retries a round the provider errored out of", () => {
    expect(
      shouldFallBackToProse({ errored: true, errorCode: "upstream_error", filesWritten: 0 }),
    ).toBe(true);
  });

  // A second request hits these identically, so paying to find that out is the
  // opposite of helpful.
  it("does not retry an error a second request would hit identically", () => {
    for (const code of [...UNRETRYABLE]) {
      expect(shouldFallBackToProse({ errored: true, errorCode: code })).toBe(false);
    }
  });

  it("still refuses once anything was written, error or not", () => {
    expect(shouldFallBackToProse({ errored: true, errorCode: "upstream_error", filesWritten: 2 })).toBe(
      false,
    );
  });
});
