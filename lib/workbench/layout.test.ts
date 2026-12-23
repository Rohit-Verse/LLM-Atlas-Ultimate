import { describe, expect, it } from "vitest";
import { activate, close, drop, groupWith, isShown, open, openPanes, place, resize, restore, threadOnly, toggleMax, type Layout, type PaneId } from "./layout";

const ALL: PaneId[] = ["thread", "browser", "files", "changes", "terminal", "plan", "tasks", "side"];
const rectOf = (l: Layout, p: PaneId) => place(l).groups.find((g) => g.group.tabs.includes(p))!.rect;

describe("opening panes", () => {
  it("puts the first one beside the conversation and the next with it", () => {
    let l = open(threadOnly(), "browser");
    expect(rectOf(l, "thread").w).toBeCloseTo(0.44);
    expect(rectOf(l, "browser").x).toBeCloseTo(0.44);
    l = open(l, "changes");
    expect(groupWith(l, "browser")!.tabs).toEqual(["browser", "changes"]);
    expect(isShown(l, "changes")).toBe(true);
    expect(isShown(l, "browser")).toBe(false);
  });

  it("puts a terminal under them, and panes above a terminal", () => {
    const under = open(open(threadOnly(), "browser"), "terminal");
    expect(rectOf(under, "terminal").y).toBeCloseTo(0.66);
    const above = open(open(threadOnly(), "terminal"), "browser");
    expect(rectOf(above, "browser").y).toBe(0);
    expect(rectOf(above, "terminal").y).toBeCloseTo(0.64);
  });

  it("only brings an open one to the front", () => {
    const l = open(open(threadOnly(), "browser"), "changes");
    expect(openPanes(open(l, "browser"))).toEqual(openPanes(l));
    expect(isShown(open(l, "browser"), "browser")).toBe(true);
  });
});

describe("closing", () => {
  it("gives the space back, and never closes the conversation", () => {
    const l = close(open(threadOnly(), "browser"), "browser");
    expect(rectOf(l, "thread")).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(openPanes(close(l, "thread"))).toEqual(["thread"]);
  });

  it("shows the neighbouring tab", () => {
    const l = close(open(open(open(threadOnly(), "browser"), "changes"), "plan"), "plan");
    expect(isShown(l, "changes")).toBe(true);
  });
});

describe("dragging", () => {
  it("splits a group, on the side it was dropped", () => {
    let l = open(open(threadOnly(), "browser"), "changes");
    l = drop(l, "changes", groupWith(l, "browser")!.id, "right");
    expect(rectOf(l, "changes").x).toBeGreaterThan(rectOf(l, "browser").x);
    // Three side by side is one split, so each border moves on its own.
    expect(place(l).borders.map((b) => b.split)).toEqual([place(l).borders[0].split, place(l).borders[0].split]);
  });

  it("moves the last tab of a group and closes the gap", () => {
    let l = open(open(threadOnly(), "browser"), "terminal");
    l = drop(l, "terminal", groupWith(l, "browser")!.id, "center");
    expect(place(l).groups).toHaveLength(2);
    expect(groupWith(l, "terminal")!.tabs).toEqual(["browser", "terminal"]);
  });

  it("does nothing when a lone pane is dropped on itself", () => {
    const l = open(threadOnly(), "browser");
    expect(drop(l, "browser", groupWith(l, "browser")!.id, "right")).toBe(l);
  });
});

describe("resizing", () => {
  it("moves one border and stops before a pane disappears", () => {
    const l = open(threadOnly(), "browser");
    const b = place(l).borders[0];
    expect(rectOf(resize(l, b.split, 0, 0.6), "thread").w).toBeCloseTo(0.6);
    expect(rectOf(resize(l, b.split, 0, 0.99), "browser").w).toBeCloseTo(0.12);
  });
});

describe("maximising", () => {
  it("covers the rest until it is toggled or another pane is asked for", () => {
    const l = toggleMax(open(open(threadOnly(), "browser"), "terminal"), "browser");
    expect(isShown(l, "browser")).toBe(true);
    expect(isShown(l, "thread")).toBe(false);
    expect(toggleMax(l, "browser").max).toBeNull();
    expect(activate(l, "terminal").max).toBeNull();
  });
});

describe("restoring a saved layout", () => {
  it("round-trips", () => {
    const l = open(open(threadOnly(), "browser"), "terminal");
    const back = restore(JSON.parse(JSON.stringify(l)), ALL)!;
    expect(openPanes(back)).toEqual(openPanes(l));
    expect(rectOf(back, "terminal").y).toBeCloseTo(rectOf(l, "terminal").y);
  });

  it("drops panes that no longer exist and repeats, and refuses one without a conversation", () => {
    const l = open(threadOnly(), "browser");
    expect(openPanes(restore(l, ["thread"])!)).toEqual(["thread"]);
    expect(restore({ root: { kind: "group", tabs: ["browser"], active: "browser" } }, ALL)).toBeNull();
    expect(restore(null, ALL)).toBeNull();
    expect(openPanes(restore({ root: { kind: "group", tabs: ["thread", "thread"], active: "x" } }, ALL)!)).toEqual(["thread"]);
  });
});
