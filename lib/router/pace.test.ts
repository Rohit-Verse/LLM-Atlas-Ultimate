import { beforeEach, describe, expect, it } from "vitest";
import { askAgain, busyFrom, byPace, forgetTrouble, noteAnswer, noteTrouble, troubleFrom, troubleWith } from "./pace";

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

  it("knows a refusal for the moment from one for the day", () => {
    const busy = (status: number, said: string, after?: string) => busyFrom(route("a"), status, said, after)?.ms;
    expect(busy(429, "slow down", "1")).toBe(8_000);
    expect(busy(429, "slow down", "25")).toBe(25_000);
    expect(busy(503, "down")).toBe(20_000);
    // Not worth waiting for in front of the screen.
    expect(busy(429, "slow down", "600")).toBeUndefined();
    expect(busy(429, "Rate limit exceeded: free-models-per-day")).toBeUndefined();
    expect(busy(404, "gone")).toBeUndefined();
  });

  it("asks a full model twice more, and a host that is down once for all its models", () => {
    const [full, down, too] = [{ id: "full" }, { id: "down" }, { id: "too" }];
    const line = askAgain<{ id: string }>(6);
    const limit = busyFrom(route("a"), 429, "full")!;
    const outage = busyFrom(route("b"), 503, "no safety check")!;
    line.refused(down, outage, 0);
    line.refused(too, outage, 0);
    line.refused(full, limit, 0);
    expect(line.due(7_999)).toBeUndefined();
    expect(line.due(8_000)).toBe(full);
    line.refused(full, limit, 9_000);
    expect(line.due(17_000)).toBe(full);
    line.refused(full, limit, 18_000);
    expect(line.due(20_000)).toBe(down);
    line.refused(down, outage, 21_000);
    expect(line.at()).toBeUndefined();
  });

  it("spends no more than it may", () => {
    const line = askAgain<{ id: string }>(1);
    const [a, b] = [{ id: "a" }, { id: "b" }];
    line.refused(a, busyFrom(route("a"), 429, "full")!, 0);
    line.refused(b, busyFrom(route("b"), 429, "full")!, 0);
    expect(line.due(10_000)).toBe(a);
    line.refused(a, busyFrom(route("a"), 429, "full")!, 11_000);
    expect(line.due(60_000)).toBeUndefined();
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
