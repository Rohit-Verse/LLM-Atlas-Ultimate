import { describe, expect, it } from "vitest";
import { COLS, ROWS, groundOf, groundSoon, peaksOf, type ReliefModel } from "./ground";

const model = (id: string, score: number, price: number, date: string): ReliefModel => ({ id, name: id, score, price, date });
const MODELS = [model("strong", 65, 8, "2026-12-01"), model("middle", 40, 0.5, "2026-08-01"), model("small", 15, 0.05, "2026-03-01")];

describe("the land of the 3D map", () => {
  it("puts what costs more to the right, what is newer to the front, and makes what is better higher", () => {
    const [strong, middle, small] = peaksOf(MODELS);
    expect(strong.x).toBeGreaterThan(middle.x);
    expect(middle.x).toBeGreaterThan(small.x);
    expect(strong.z).toBeGreaterThan(middle.z);
    expect(middle.z).toBeGreaterThan(small.z);
    const ground = groundOf([strong, middle, small]);
    expect(ground.at(strong.x, strong.z)).toBeGreaterThan(ground.at(middle.x, middle.z));
    expect(ground.at(middle.x, middle.z)).toBeGreaterThan(ground.at(small.x, small.z));
  });

  it("stands every model on the same place each time, and two alike apart", () => {
    const twins = [...MODELS, model("twin", 65, 8, "2026-12-01")];
    expect(peaksOf(twins)).toEqual(peaksOf(twins));
    const [a, , , b] = peaksOf(twins);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.005);
  });

  it("leaves out what has no price, score or date", () => {
    expect(peaksOf([...MODELS, model("free", 30, 0, "2026-01-01"), model("unrated", 0, 1, "2026-01-01"), model("undated", 30, 1, "soon")])).toHaveLength(3);
  });

  it("still has land when nothing is rated yet, with no name on it", () => {
    const peaks = peaksOf([]);
    expect(peaks.length).toBeGreaterThan(5);
    expect(peaks.every((p) => p.model === null)).toBe(true);
    expect(Math.max(...groundOf(peaks).heights)).toBeGreaterThan(0.2);
  });

  it("lets a peak sink and brings back exactly the same land", () => {
    const peaks = peaksOf(MODELS);
    const ground = groundOf(peaks);
    const before = ground.heights.slice();
    const [strong, middle] = peaks;
    const height = ground.at(strong.x, strong.z);
    ground.raise([0, 1, 1]);
    expect(ground.at(strong.x, strong.z)).toBeLessThan(height * 0.25);
    expect(ground.at(middle.x, middle.z)).toBeGreaterThan(0.1);
    ground.raise([1, 1, 1]);
    expect(ground.heights).toEqual(before);
  });

  it("is the same land when it is built bit by bit", async () => {
    const peaks = peaksOf(MODELS);
    const [once, soon] = [groundOf(peaks), await groundSoon(peaks)];
    expect(soon.heights).toEqual(once.heights);
    expect(soon.slopes).toEqual(once.slopes);
  });

  it("is sea all round, so that the land has no cut edge", () => {
    const { heights } = groundOf(peaksOf(MODELS));
    for (let i = 0; i < COLS; i++) expect(Math.max(heights[i], heights[(ROWS - 1) * COLS + i])).toBeLessThan(0);
    for (let j = 0; j < ROWS; j++) expect(Math.max(heights[j * COLS], heights[j * COLS + COLS - 1])).toBeLessThan(0);
  });
});
