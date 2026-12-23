import { beforeEach, describe, expect, it, vi } from "vitest";
import { installSnapshot, resetSnapshot } from "@/lib/catalog/snapshot";
import { makeModel, makeSnapshot } from "@/lib/catalog/__fixtures__/snapshots";
import { AUTO_FREE_MODEL_ID } from "@/lib/catalog/agent-tier";
import { createRecovery } from "./recovery";
import { followSwaps } from "./swap";

const start = (modelId: string) => {
  const model = createRecovery({ modelId, signal: new AbortController().signal, fallbacks: () => ["quick", "third"] });
  const onWaiting = vi.fn();
  const onSwap = vi.fn();
  return { model, onWaiting, onSwap, follow: followSwaps(model, { onWaiting, onSwap }) };
};

describe("followSwaps", () => {
  beforeEach(() => {
    resetSnapshot();
    installSnapshot(makeSnapshot([makeModel({ id: "chosen", name: "Kimi" }), makeModel({ id: "quick", name: "Flash" })]));
  });

  it("says who else was asked, then keeps the run on the one that answered", () => {
    const { model, onWaiting, onSwap, follow } = start("chosen");
    follow({ type: "asking", model: "quick", because: "slow" });
    expect(onWaiting).toHaveBeenCalledWith("Kimi is slow, so Flash was asked too");
    follow({ type: "meta", provider: "openrouter", model: "quick" });
    expect(onSwap).toHaveBeenCalledWith({ from: "chosen", to: "quick", text: "Kimi was slow, so Flash answered" });
    expect(model.modelId).toBe("quick");
  });

  it("does nothing when the chosen model answered", () => {
    const { model, onSwap, follow } = start("chosen");
    follow({ type: "meta", provider: "nvidia" });
    follow({ type: "meta", provider: "nvidia", model: "chosen" });
    expect(onSwap).not.toHaveBeenCalled();
    expect(model.modelId).toBe("chosen");
  });

  it("explains nothing when no model was chosen", () => {
    const { onWaiting, onSwap, follow } = start(AUTO_FREE_MODEL_ID);
    follow({ type: "asking", model: "quick", because: "slow" });
    expect(onWaiting).toHaveBeenCalledWith("Still waiting, so Flash was asked too");
    follow({ type: "meta", model: "quick" });
    expect(onSwap).toHaveBeenCalledWith({ from: AUTO_FREE_MODEL_ID, to: "quick", text: undefined });
  });

  it("does not go back to the one that answered when it fails later", async () => {
    const { model, follow } = start("chosen");
    follow({ type: "meta", model: "quick" });
    expect(await model.recover({ message: "gone", status: 404 }, 1)).toBe("new_model");
    expect(model.modelId).toBe("third");
  });
});
