import { describe, expect, it } from "vitest";
import { compareActivity } from "./activity";

describe("what the menu says about a comparison", () => {
  it("counts who has answered, without those that need a key", () => {
    const lanes = [{ status: "done" }, { status: "streaming" }, { status: "idle", blocked: "no-key" }];
    expect(compareActivity(lanes, "Tides")).toEqual([{ id: "compare", title: "Tides", note: "1 of 2 have answered", href: "/compare" }]);
  });

  it("is gone when nothing is on its way any more, also when one failed", () => {
    expect(compareActivity([{ status: "done" }, { status: "error" }])).toEqual([]);
    expect(compareActivity([])).toEqual([]);
  });

  it("is there from the moment it waits in line", () => {
    expect(compareActivity([{ status: "queued" }])[0].title).toBe("Comparison");
  });
});
