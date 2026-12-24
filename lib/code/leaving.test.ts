import { beforeEach, describe, expect, it, vi } from "vitest";
import { publishActivity } from "@/lib/workbench/activity";
import { leaveFor, useLeaving } from "./leaving";

const at = (id: string) => publishActivity("code", [{ id, title: "", note: "", href: "" }]);

beforeEach(() => {
  publishActivity("code", []);
  useLeaving.setState({ go: null });
});

describe("going to another task", () => {
  it("just goes when nothing is at work", () => {
    const go = vi.fn();
    leaveFor(go, { projectId: "p1" });
    expect(go).toHaveBeenCalled();
  });

  it("goes back to the task at work, and to its project, without a question", () => {
    at("code:p1:t1");
    const go = vi.fn();
    leaveFor(go, { projectId: "p1", taskId: "t1" });
    leaveFor(go, { projectId: "p1" });
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("asks before another task, another project or a new one ends it", () => {
    at("code:p1:t1");
    const go = vi.fn();
    for (const to of [{ projectId: "p1", taskId: "t2" }, { projectId: "p2" }, undefined]) {
      useLeaving.setState({ go: null });
      leaveFor(go, to);
      expect(useLeaving.getState().go).toBe(go);
    }
    expect(go).not.toHaveBeenCalled();
  });
});
