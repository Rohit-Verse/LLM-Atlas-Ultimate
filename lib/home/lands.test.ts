import { describe, expect, it } from "vitest";
import { DEEP, WIDE } from "@/lib/relief/ground";
import type { HomeModel } from "./data";
import { bare, onDay, rangeOf, trail } from "./lands";

const model = (id: string, date: string, score: number, price: number): HomeModel => ({ id, name: id, maker: "x", score, price, open: false, date, reads: 1 });
const models = [
  model("ancient", "2024-01-01", 20, 5),
  model("cheap", "2026-09-10", 30, 0.1),
  model("dear", "2026-10-20", 60, 20),
  model("twin", "2026-10-20", 60, 20),
  model("broken", "someday", 90, 1),
  model("newest", "2026-12-01", 50, 1),
];

describe("the range of models", () => {
  const range = rangeOf(models)!;
  const at = (id: string) => range.peaks[range.models.findIndex((m) => m.id === id)];

  it("runs from left to right with time, cheap ones in front, and leaves out what has no date", () => {
    expect(range.models.map((m) => m.id)).toEqual(["ancient", "cheap", "dear", "twin", "newest"]);
    expect(at("cheap").x).toBeLessThan(at("newest").x);
    expect(at("cheap").z).toBeGreaterThan(at("dear").z);
    expect(at("dear").h).toBeGreaterThan(at("cheap").h);
    for (const p of range.peaks) expect(Math.abs(p.x) < WIDE / 2 && Math.abs(p.z) < DEEP / 2).toBe(true);
  });

  it("keeps two of one day and price apart, and stands the same every time", () => {
    expect([at("dear").x, at("dear").z]).not.toEqual([at("twin").x, at("twin").z]);
    expect(rangeOf([...models].reverse())!.peaks).toHaveLength(5);
    expect(rangeOf(models)).toEqual(range);
  });

  it("begins at most some 200 days before the newest, with what was there before", () => {
    expect(range.days).toBeLessThanOrEqual(205);
    expect(onDay(range, 0).text).toBe("1 rated model. ancient stands highest, with 20.");
    expect(onDay(range, range.days)).toEqual({ date: "1 December", text: "5 rated models. dear stands highest, with 60." });
    expect(range.months.at(-1)!.text).toBe("December");
  });

  it("is not there for too few models or too few days", () => {
    expect(rangeOf(models.slice(0, 4))).toBeNull();
    expect(rangeOf(["a", "b", "c", "d", "e"].map((id) => model(id, "2026-12-01", 40, 1)))).toBeNull();
  });
});

it("a way up ends on the summit, and comes nearer all the time", () => {
  const top = bare(0.4, -0.2, 0.5, 0.25);
  const way = trail(top);
  expect(way(1)[0]).toBeCloseTo(top.x);
  expect(way(1)[1]).toBeCloseTo(top.z);
  const far = [0, 0.25, 0.5, 0.75, 1].map((s) => Math.hypot(way(s)[0] - top.x, way(s)[1] - top.z));
  expect(far).toEqual([...far].sort((a, b) => b - a));
});
