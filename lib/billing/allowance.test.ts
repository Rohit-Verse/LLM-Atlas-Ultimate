import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: () => null }));

import { PERIOD_MS, allowanceMessage, checkAllowance } from "./allowance";
import { getPlan } from "./plans";

const free = getPlan("free")!;
const NOW = Date.UTC(2026, 11, 16);

/** A spend function returning `burst` for the short window and `period` for the long one. */
const spend = (burst: number, period: number) => async (_: string, since: number) =>
  since <= NOW - PERIOD_MS ? period : burst;

describe("checkAllowance", () => {
  it("allows a call under both windows", async () => {
    expect(await checkAllowance("u", free, { now: NOW, spend: spend(0, 0) })).toEqual({ ok: true });
  });

  it("blocks once the rolling period allowance is spent", async () => {
    const d = await checkAllowance("u", free, { now: NOW, spend: spend(0, free.allowance.periodMicroUsd) });
    expect(d).toMatchObject({ ok: false, scope: "period" });
  });

  it("blocks a burst inside the short window", async () => {
    const d = await checkAllowance("u", free, { now: NOW, spend: spend(free.allowance.burstMicroUsd, 1) });
    expect(d).toMatchObject({ ok: false, scope: "burst", retryAfterMs: 5 * 3_600_000 });
    if (!d.ok) expect(allowanceMessage(d, free)).toMatch(/own API key/);
  });
});
