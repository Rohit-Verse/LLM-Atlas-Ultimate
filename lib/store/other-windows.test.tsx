import { beforeEach, describe, expect, it } from "vitest";
import { useFlow } from "@/lib/flow/store";
import { useBench } from "@/lib/bench/store";
import { useProjectsStore } from "./projects-store";

/** What the browser does here when another window has saved. */
function savedElsewhere(name: string, change: (state: Record<string, unknown>) => void) {
  const kept = JSON.parse(localStorage.getItem(name) ?? "null") as { state: Record<string, unknown>; version: number };
  change(kept.state);
  const newValue = JSON.stringify(kept);
  localStorage.setItem(name, newValue);
  window.dispatchEvent(new StorageEvent("storage", { key: name, newValue, storageArea: localStorage }));
}

beforeEach(() => localStorage.clear());

describe("two windows of Atlas", () => {
  it("keep what each of them made", () => {
    useProjectsStore.getState().create("Alpha");
    savedElsewhere("atlas-chat-projects", (s) => void (s.projects = [...(s.projects as object[]), { ...(s.projects as object[])[0], id: "other", name: "Beta" }]));
    useProjectsStore.getState().create("Gamma");
    const names = (JSON.parse(localStorage.getItem("atlas-chat-projects")!).state.projects as { name: string }[]).map((p) => p.name).sort();
    expect(names).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("share saved flows, not the one that is being drawn", () => {
    useFlow.setState({ name: "Mine" });
    savedElsewhere("atlas-flow", (s) => {
      s.name = "Theirs";
      s.saved = [{ id: "x", name: "Kept" }];
    });
    expect(useFlow.getState().name).toBe("Mine");
    expect(useFlow.getState().saved).toEqual([{ id: "x", name: "Kept" }]);
  });

  it("leave a run alone that is going on", () => {
    useBench.setState({ running: true, models: ["mine"] });
    savedElsewhere("atlas-bench", (s) => void (s.models = ["theirs"]));
    expect(useBench.getState().models).toEqual(["mine"]);
    useBench.setState({ running: false });
    savedElsewhere("atlas-bench", (s) => void (s.models = ["theirs"]));
    expect(useBench.getState().models).toEqual(["theirs"]);
  });
});
