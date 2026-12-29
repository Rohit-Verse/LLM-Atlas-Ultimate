import { describe, expect, it } from "vitest";
import { createRecovery, failureReason, heldUpBy, type RecoveryOptions } from "./recovery";

function make(over: Partial<RecoveryOptions> = {}) {
  const waits: number[] = [];
  const switches: string[] = [];
  const r = createRecovery({
    modelId: "a",
    signal: new AbortController().signal,
    random: () => 0.5,
    sleep: async (ms) => void waits.push(ms),
    onSwitch: (s) => switches.push(`${s.from}>${s.to}`),
    ...over,
  });
  return { r, waits, switches };
}
const busy = { message: "busy", status: 503, code: "overloaded" };

describe("createRecovery", () => {
  it("tries again, then moves to the next model, and stays there", async () => {
    const { r, waits, switches } = make({ fallbacks: () => ["a", "b", "c"] });
    expect(await r.recover(busy, 1)).toBe("retry");
    expect(await r.recover(busy, 2)).toBe("new_model");
    expect(r.modelId).toBe("b");
    expect(waits).toHaveLength(1);
    // A later failure in the same run does not go back to the one that was down.
    expect(await r.recover({ message: "gone", status: 410 }, 1)).toBe("new_model");
    expect(r.modelId).toBe("c");
    expect(switches).toEqual(["a>b", "b>c"]);
    expect(await r.recover({ message: "gone", status: 410 }, 1)).toBe("give_up");
  });

  it("is patient with the only model there is", async () => {
    const { r } = make();
    const said = [];
    for (let i = 1; i <= 5; i++) said.push(await r.recover(busy, i));
    expect(said).toEqual(["retry", "retry", "retry", "retry", "give_up"]);
  });

  it("waits as long as it is told to, unless another model is quicker", async () => {
    const alone = make();
    await alone.r.recover({ message: "slow down", status: 429, retryAfterMs: 30_000 }, 1);
    expect(alone.waits[0]).toBeGreaterThanOrEqual(30_000);
    const two = make({ fallbacks: () => ["b"] });
    expect(await two.r.recover({ message: "slow down", status: 429, retryAfterMs: 30_000 }, 1)).toBe("new_model");
    expect(two.waits).toEqual([]);
  });

  it("waits out a dropped connection instead of blaming the model", async () => {
    const { r, switches } = make({ fallbacks: () => ["b"] });
    const offline = { message: "offline", status: 0, code: "network_unreachable" };
    for (let i = 1; i <= 4; i++) expect(await r.recover(offline, i)).toBe("retry");
    expect(switches).toEqual([]);
  });

  it("tells a new question at once that nobody is there, and lets a task under way wait", async () => {
    const nobody = { message: "None of the free models is answering right now.", status: 503, code: "nobody_answered" };
    const asked = make({ fallbacks: () => ["b"] });
    expect(await asked.r.recover(nobody, 1)).toBe("give_up");
    expect(asked.switches).toEqual([]);
    const working = make({ fallbacks: () => ["b"] });
    expect(await working.r.recover(nobody, 1, true)).toBe("retry");
    expect(await working.r.recover(nobody, 2, true)).toBe("retry");
    expect(await working.r.recover(nobody, 3, true)).toBe("give_up");
    expect(working.waits).toEqual([20_000, 45_000]);
    expect(heldUpBy(nobody, "Best free model")).not.toContain("Best free model");
  });

  it("waits for a minute's allowance, and not for a day's", async () => {
    const spent = (retryAfterMs: number) => ({ message: "used up", status: 429, code: "quota_exhausted", retryAfterMs });
    const soon = make();
    expect(await soon.r.recover(spent(40_000), 1)).toBe("retry");
    expect(soon.waits[0]).toBeGreaterThanOrEqual(40_000);
    const tomorrow = make();
    expect(await tomorrow.r.recover(spent(5 * 3_600_000), 1)).toBe("give_up");
    expect(tomorrow.waits).toEqual([]);
  });

  it("does not retry what only the user can fix", async () => {
    const { r } = make({ fallbacks: () => ["b"] });
    expect(await r.recover({ message: "bad key", status: 401, code: "unauthorized" }, 1)).toBe("give_up");
    expect(failureReason({ message: "x", status: 429 })).toContain("rate limited");
  });
});
