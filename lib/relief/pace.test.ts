import { beforeEach, describe, expect, it } from "vitest";
import { createPace, resetPace } from "./pace";

const run = (p: ReturnType<typeof createPace>, step: number, n = 24) => Array.from({ length: n }, () => p.after(step)).filter(Boolean).length;

describe("the detail of the landscape", () => {
  beforeEach(resetPace);

  it("stays at its best while the machine keeps up", () => {
    const p = createPace();
    expect(run(p, 16.7, 240)).toBe(0);
    expect(p.detail).toBe(1);
  });

  it("goes down step by step, and in the end the land stands still", () => {
    const p = createPace();
    expect(run(p, 40)).toBe(1);
    expect(p.detail).toBeCloseTo(0.72);
    run(p, 40, 24 * 2);
    expect(p.detail).toBe(0.45);
    expect(p.tired).toBe(false);
    run(p, 40);
    expect(p.tired).toBe(true);
  });

  it("does not mind a page that holds up a few pictures", () => {
    const p = createPace();
    for (let i = 0; i < 48; i++) p.after(i % 4 ? 16.7 : 120);
    expect(p.detail).toBe(1);
  });

  it("does not count pictures that do not follow on each other", () => {
    const p = createPace();
    for (let i = 0; i < 20; i++) {
      run(p, 60, 10);
      p.pause();
    }
    expect(p.detail).toBe(1);
  });

  it("is found once for all of them", () => {
    run(createPace(), 40);
    expect(createPace().detail).toBeCloseTo(0.72);
  });
});
