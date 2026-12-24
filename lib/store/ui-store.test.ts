import { beforeEach, describe, expect, it, vi } from "vitest";

// The store only keeps anything where there is a place to keep it.
vi.hoisted(() => {
  const kept = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  (globalThis as { window?: unknown }).window = { localStorage };
});

import { useUIStore } from "./ui-store";

const migrate = (state: object, version: number) => useUIStore.persist.getOptions().migrate!(state, version) as { activeModelId: string; recentModelIds: string[] };

describe("the model in use", () => {
  beforeEach(() => useUIStore.setState({ activeModelId: "", recentModelIds: [] }));

  it("is remembered as used only when somebody picked it", () => {
    const { setActiveModel } = useUIStore.getState();
    setActiveModel("default", false);
    expect(useUIStore.getState()).toMatchObject({ activeModelId: "default", recentModelIds: [] });
    setActiveModel("mine");
    setActiveModel("opened-chat", false);
    expect(useUIStore.getState()).toMatchObject({ activeModelId: "opened-chat", recentModelIds: ["mine"] });
  });

  it("goes back to the default of today where nobody ever chose one", () => {
    expect(migrate({ activeModelId: "old-default", recentModelIds: ["old-default"] }, 2)).toMatchObject({ activeModelId: "", recentModelIds: [] });
  });

  it("stays what somebody chose", () => {
    const chosen = { activeModelId: "mine", recentModelIds: ["mine", "old-default"] };
    expect(migrate(chosen, 2)).toMatchObject(chosen);
    expect(migrate({ activeModelId: "x", recentModelIds: ["x"] }, 3)).toMatchObject({ activeModelId: "x" });
  });
});
