import { describe, expect, it } from "vitest";
import { coverPaths, groundOf, trace } from "./contours";
import { placeLabels } from "./labels";

describe("contours", () => {
  const one = groundOf([{ x: 50, y: 50, width: 15, height: 15 }], 100, 100, 5);

  it("draws a closed ring around a single hill", () => {
    const ends = new Map<string, number>();
    const key = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`;
    trace(one, one.max / 2, (x1, y1, x2, y2) => {
      for (const k of [key(x1, y1), key(x2, y2)]) ends.set(k, (ends.get(k) ?? 0) + 1);
    });
    expect(ends.size).toBeGreaterThan(8);
    // Every point is shared by two pieces, so the line has no loose end.
    expect([...ends.values()].every((n) => n === 2)).toBe(true);
  });

  it("puts the ring where the ground is that high", () => {
    trace(one, one.max * 0.5, (x, y) => {
      const r = Math.hypot(x * 5 - 50, y * 5 - 50);
      expect(r).toBeGreaterThan(15);
      expect(r).toBeLessThan(20);
    });
  });

  it("gives the same name the same cover, and another name another one", () => {
    expect(coverPaths("Support bot", 360, 112)).toEqual(coverPaths("Support bot", 360, 112));
    expect(coverPaths("Support bot", 360, 112)).not.toEqual(coverPaths("Handbook", 360, 112));
    for (const d of coverPaths("日本語", 360, 112)) expect(d).toMatch(/^(M[\d.-]+ [\d.-]+L[\d.-]+ [\d.-]+)+$/);
  });
});

describe("placeLabels", () => {
  const size = { width: 300, height: 200 };

  it("never lets two names touch, and keeps the most important", () => {
    const spots = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, x: 150 + (i % 4) * 6, y: 100 + Math.floor(i / 4) * 6, text: "A model name" }));
    const placed = placeLabels(spots, spots, size);
    expect(placed[0].id).toBe("m0");
    expect(placed.length).toBeLessThan(spots.length);
    const boxes = placed.map((p) => {
      const w = p.text.length * 6 + 4;
      const left = p.anchor === "start" ? p.x : p.anchor === "end" ? p.x - w : p.x - w / 2;
      return { left, right: left + w, top: p.y - 10, bottom: p.y + 3 };
    });
    for (const a of boxes) for (const b of boxes) if (a !== b) expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).toBe(false);
  });

  it("turns a name inward at the edge", () => {
    const [p] = placeLabels([{ id: "a", x: 290, y: 100, text: "At the edge" }], [{ x: 290, y: 100 }], size);
    expect(p.anchor).toBe("end");
  });

  it("stops at the limit", () => {
    const far = [40, 120, 200].map((x) => ({ id: String(x), x, y: x / 2 + 20, text: "Name" }));
    expect(placeLabels(far, far, { ...size, max: 2 })).toHaveLength(2);
  });
});
