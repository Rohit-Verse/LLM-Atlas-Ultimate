import { describe, expect, it } from "vitest";
import { ALL_LESSONS, TRACKS } from "./curriculum";
import { findLessons, outline, placeOf } from "./outline";

const parts = outline(TRACKS);

describe("the outline of the course", () => {
  it("lists every lesson, without the texts", () => {
    expect(parts.flatMap((p) => p.lessons.map((l) => l.id))).toEqual(ALL_LESSONS.map((l) => l.id));
    expect(JSON.stringify(parts).length).toBeLessThan(JSON.stringify(TRACKS).length / 10);
  });

  it("leaves the addresses of the other two pages free", () => {
    for (const l of ALL_LESSONS) expect(["practice", "results"]).not.toContain(l.id);
  });

  it("knows what comes before and after, across parts", () => {
    const last = parts[0].lessons.at(-1)!;
    const place = placeOf(parts, last.id)!;
    expect(place.part.id).toBe(parts[0].id);
    expect(place.number).toBe(parts[0].lessons.length);
    expect(place.next?.id).toBe(parts[1].lessons[0].id);
    expect(placeOf(parts, parts[0].lessons[0].id)!.prev).toBeUndefined();
    expect(placeOf(parts, "nothing")).toBeUndefined();
  });

  it("finds a lesson by its words and its level", () => {
    expect(findLessons(parts, "token").map((l) => l.id)).toContain("what-is-a-token");
    expect(findLessons(parts, "expert").every((l) => l.difficulty === "expert" || /expert/i.test(l.title + l.summary))).toBe(true);
    expect(findLessons(parts, "zzz")).toEqual([]);
  });
});
