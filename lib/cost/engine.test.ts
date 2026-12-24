import { describe, expect, it } from "vitest";
import { makeModel } from "@/lib/catalog/__fixtures__/snapshots";
import { apiMonthlyCost, breakEvenRequestsPerDay, selfHostEstimate, selfHostMonthly, tokensPerMonth, type Workload } from "./engine";

const model = makeModel({ id: "m", pricing: { inputPerM: 2, outputPerM: 10, cachedInputPerM: 0.5, effectiveFrom: "2026-01-01" } });
const work = (over: Partial<Workload> = {}): Workload => ({ requestsPerDay: 1_000, avgInputTokens: 1_000, avgOutputTokens: 100, cachedRatio: 0, peakFactor: 1, ...over });

describe("what a month costs", () => {
  it("is thirty days of input and output, each at its own price", () => {
    expect(tokensPerMonth(work())).toEqual({ inTok: 30_000_000, outTok: 3_000_000, total: 33_000_000 });
    const cost = apiMonthlyCost(model, work());
    expect(cost).toMatchObject({ input: 60, output: 30, total: 90, cacheSavings: 0 });
    expect(cost.perRequest).toBeCloseTo(0.003);
    expect(cost.per1kRequests).toBeCloseTo(3);
  });

  it("is less where the same input comes from a cache", () => {
    const cost = apiMonthlyCost(model, work({ cachedRatio: 0.5 }));
    expect(cost.input).toBeCloseTo(37.5);
    expect(cost.cacheSavings).toBeCloseTo(22.5);
  });

  it("saves nothing from a cache nobody sells", () => {
    const plain = makeModel({ id: "p", pricing: { inputPerM: 2, outputPerM: 10, effectiveFrom: "2026-01-01" } });
    expect(apiMonthlyCost(plain, work({ cachedRatio: 0.9 }))).toMatchObject({ total: 90, cacheSavings: 0 });
  });

  it("is nothing for a free model or for no requests, and never divides by zero", () => {
    expect(apiMonthlyCost(makeModel({ id: "free" }), work()).total).toBe(0);
    expect(apiMonthlyCost(model, work({ requestsPerDay: 0 }))).toMatchObject({ total: 0, perRequest: 0 });
  });
});

describe("your own computers instead", () => {
  const own = { gpuHourly: 2, gpuCount: 2, throughputTps: 100, utilization: 0.5, overhead: 0.25 };

  it("cost the same whatever is asked, and can be too few", () => {
    expect(selfHostMonthly(own)).toBeCloseTo(3_650);
    expect(selfHostEstimate(own, work()).saturated).toBe(false);
    expect(selfHostEstimate(own, work({ requestsPerDay: 100_000, avgOutputTokens: 1_000 })).saturated).toBe(true);
    expect(selfHostEstimate({ ...own, utilization: 0 }, work()).costPerMtok).toBe(0);
  });

  it("pay off from a certain number of requests, or never", () => {
    const from = breakEvenRequestsPerDay(model, work(), 3_650);
    expect(apiMonthlyCost(model, work({ requestsPerDay: from })).total).toBeCloseTo(3_650);
    expect(breakEvenRequestsPerDay(makeModel({ id: "free" }), work(), 3_650)).toBe(Infinity);
  });
});
