import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFromEnd } from "./use-from-end";

describe("a long conversation, read from its end", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const open = (count: number, key = "a") => renderHook(({ count, key }) => useFromEnd(count, key), { initialProps: { count, key } });
  const later = (ms = 1_000) => {
    for (let i = 0; i < ms / 50; i++) act(() => void vi.advanceTimersByTime(50));
  };

  it("begins with the last one, and then has them all", () => {
    const { result } = open(9);
    expect(result.current).toBe(8);
    later();
    expect(result.current).toBe(0);
  });

  it("lets nothing go when something is added", () => {
    const { result, rerender } = open(9);
    later();
    rerender({ count: 10, key: "a" });
    expect(result.current).toBe(0);
  });

  it("begins at the end again for another one, and for one that has just been read", () => {
    const { result, rerender } = open(9);
    later();
    rerender({ count: 20, key: "b" });
    expect(result.current).toBe(19);
    later();
    rerender({ count: 0, key: "c" });
    expect(result.current).toBe(0);
    rerender({ count: 12, key: "c" });
    expect(result.current).toBe(11);
  });

  it("never leaves out what is there when some are taken away", () => {
    const { result, rerender } = open(9);
    rerender({ count: 3, key: "a" });
    expect(result.current).toBeLessThanOrEqual(2);
  });
});
