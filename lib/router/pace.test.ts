import { beforeEach, describe, expect, it } from "vitest";
import { byPace, forgetTrouble, noteAnswer, noteTrouble, troubleFrom, troubleWith } from "./pace";

const route = (model: string) => ({ provider: "nvidia" as const, model });
const order = (list: { route: { model: string } }[]) => list.map((r) => r.route.model).join(" ");

describe("pace", () => {
  beforeEach(forgetTrouble);

  it("remembers trouble for a while, and forgets it on an answer", () => {
    noteTrouble(route("a"), "slow", 0);
    expect(troubleWith(route("a"), 60_000)).toBe("slow");
    expect(troubleWith(route("a"), 6 * 60_000)).toBeUndefined();
    noteTrouble(route("a"), "gone", 0);
    noteAnswer(route("a"));
    expect(troubleWith(route("a"), 1)).toBeUndefined();
  });

  it("reads trouble from a status, but not from a rejected request", () => {
    expect(troubleFrom(404)).toBe("gone");
    expect(troubleFrom(429)).toBe("busy");
    expect(troubleFrom(503)).toBe("busy");
    expect(troubleFrom(400)).toBeUndefined();
  });

  it("asks the chosen model first, healthy stand-ins next, troubled routes last", () => {
    noteTrouble(route("b"), "busy", 0);
    noteTrouble(route("d"), "gone", 0);
    const list = [
      { route: route("a"), chosen: true },
      { route: route("b"), chosen: true },
      { route: route("c"), chosen: false },
      { route: route("d"), chosen: false },
      { route: route("e"), chosen: false },
    ];
    expect(order(byPace(list, 1))).toBe("a c e b d");
  });

  it("still asks a chosen model that was slow first", () => {
    noteTrouble(route("a"), "slow", 0);
    noteTrouble(route("b"), "slow", 0);
    const list = [
      { route: route("a"), chosen: true },
      { route: route("b"), chosen: false },
      { route: route("c"), chosen: false },
    ];
    expect(order(byPace(list, 1))).toBe("a c b");
  });
});
