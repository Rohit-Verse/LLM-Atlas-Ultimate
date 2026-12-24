import { describe, expect, it } from "vitest";
import { climb, standing } from "./climb";

describe("the climb", () => {
  it("goes up from part to part and stays inside the picture", () => {
    for (const width of [340, 1100]) {
      const { stops, y } = climb(9, width, 260);
      expect(stops).toHaveLength(9);
      expect(stops[8].y).toBeLessThan(stops[0].y - 100);
      for (let x = 0; x <= width; x += 10) {
        expect(y(x)).toBeGreaterThan(20);
        expect(y(x)).toBeLessThan(260);
      }
    }
  });

  it("draws a path from where to where it is asked", () => {
    const { path } = climb(9, 1100, 260);
    expect(path(0, 0, 40)).toMatch(/^M0\.0 [\d.]+L.*40\.0 [\d.]+$/);
    expect(path()).not.toContain("NaN");
  });

  it("knows where somebody stands", () => {
    const part = (done: number, total = 4) => ({ done, total });
    expect(standing([part(0), part(0)])).toBe(0);
    expect(standing([part(4), part(2), part(0)])).toBe(1.5);
    expect(standing([part(4), part(4)])).toBe(1);
  });
});
