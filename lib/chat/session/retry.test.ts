import { describe, expect, it } from "vitest";
import { backoffMs, isTransient, planRetry, sleep } from "./retry";

describe("isTransient", () => {
  it("retries what clears up on its own", () => {
    expect(isTransient({ message: "x", code: "rate_limited" })).toBe(true);
    expect(isTransient({ message: "x", code: "all_routes_timed_out" })).toBe(true);
    expect(isTransient({ message: "x", status: 503 })).toBe(true);
    expect(isTransient({ message: "Failed to fetch", network: true })).toBe(true);
  });

  // These fail the same way the second time, and waiting only delays the
  // message that tells the user what to do.
  it("does not retry what will fail again", () => {
    expect(isTransient({ message: "x", code: "key_required" })).toBe(false);
    expect(isTransient({ message: "x", code: "quota_exhausted" })).toBe(false);
    expect(isTransient({ message: "x", code: "provider_key_invalid" })).toBe(false);
    expect(isTransient({ message: "x", status: 400 })).toBe(false);
    expect(isTransient({ message: "context length exceeded" })).toBe(false);
  });
});

describe("backoffMs", () => {
  it("grows, with bounded jitter", () => {
    expect(backoffMs(1, () => 0)).toBe(1500);
    expect(backoffMs(2, () => 0)).toBe(3900);
    expect(backoffMs(1, () => 1)).toBe(1875);
    expect(backoffMs(10, () => 0)).toBe(15000);
  });
});

describe("planRetry", () => {
  const transient = { message: "x", code: "upstream_error" };
  it("retries a transient failure that produced nothing", () => {
    expect(planRetry({ failure: transient, produced: false, aborted: false }, 1).retry).toBe(true);
  });
  it("never retries once something reached the screen", () => {
    expect(planRetry({ failure: transient, produced: true, aborted: false }, 1).retry).toBe(false);
  });
  it("never retries a stopped turn, or past the last attempt", () => {
    expect(planRetry({ failure: transient, produced: false, aborted: true }, 1).retry).toBe(false);
    expect(planRetry({ failure: transient, produced: false, aborted: false }, 3).retry).toBe(false);
  });
  it("does nothing for a turn that succeeded", () => {
    expect(planRetry({ produced: true, aborted: false }, 1).retry).toBe(false);
  });
});

describe("sleep", () => {
  it("rejects as soon as the signal fires", async () => {
    const ctrl = new AbortController();
    const p = sleep(60_000, ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
});
