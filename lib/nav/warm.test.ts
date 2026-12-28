import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canWarm, NEXT_PAGES, warmPages } from "./warm";

describe("pages fetched ahead", () => {
  let line: { saveData?: boolean; effectiveType?: string } | undefined;
  let seen: "visible" | "hidden";
  beforeEach(() => {
    vi.useFakeTimers();
    line = undefined;
    seen = "visible";
    vi.stubGlobal("navigator", { get connection() { return line; } });
    vi.stubGlobal("window", { innerWidth: 1280 });
    vi.stubGlobal("document", { get visibilityState() { return seen; } });
    vi.stubGlobal("requestIdleCallback", undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("are pages that exist", () => {
    for (const p of NEXT_PAGES) expect(existsSync(`app/(workspace)/(catalog)${p}/page.tsx`), p).toBe(true);
  });

  it("come one at a time, all but the one that is open", () => {
    const got: string[] = [];
    warmPages((h) => got.push(h), "/chat/abc");
    vi.advanceTimersByTime(2_000);
    expect(got).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(got).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    expect(got).toEqual(NEXT_PAGES.filter((p) => p !== "/chat"));
  });

  it("wait while nobody looks, and stop when told", () => {
    const got: string[] = [];
    seen = "hidden";
    const stop = warmPages((h) => got.push(h), "/");
    vi.advanceTimersByTime(30_000);
    expect(got).toEqual([]);
    seen = "visible";
    vi.advanceTimersByTime(6_000);
    expect(got.length).toBeGreaterThan(0);
    const n = got.length;
    stop();
    vi.advanceTimersByTime(60_000);
    expect(got).toHaveLength(n);
  });

  it("stay away where data is dear, the line is slow or the screen is small", () => {
    expect(canWarm(undefined, true)).toBe(true);
    expect(canWarm({ effectiveType: "4g" }, true)).toBe(true);
    expect(canWarm({ saveData: true, effectiveType: "4g" }, true)).toBe(false);
    expect(canWarm({ effectiveType: "3g" }, true)).toBe(false);
    expect(canWarm(undefined, false)).toBe(false);
  });
});
