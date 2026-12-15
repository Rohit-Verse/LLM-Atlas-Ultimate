import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ getSupabaseServer: () => null }));

import { meterCall, parseVertical } from "./meter";
import { resetUsageMemory, spendSince } from "./ledger";
import { allModels } from "@/lib/catalog";

// Any catalog model with a list price, so the recorded cost is non-zero.
const priced = allModels().find((m) => m.pricing.inputPerM > 0 && m.pricing.outputPerM > 0)!;

const base = {
  userId: "u1",
  route: "router/chat",
  vertical: "develop" as const,
  modelId: priced.id,
  byok: false,
  usage: { promptTokens: 1000, completionTokens: 500 },
};

describe("meterCall", () => {
  beforeEach(() => resetUsageMemory());

  it("records a signed-in operator-funded call so allowances can see it", async () => {
    expect(await meterCall(base)).toBe("memory");
    expect(await spendSince("u1", 0)).toBeGreaterThan(0);
  });

  it("skips anonymous callers and calls with no usage", async () => {
    expect(await meterCall({ ...base, userId: null })).toBe("skipped");
    expect(await meterCall({ ...base, usage: null })).toBe("skipped");
    expect(await meterCall({ ...base, usage: { promptTokens: 0, completionTokens: 0 } })).toBe("skipped");
  });

  it("records BYOK calls but never counts them against the allowance", async () => {
    expect(await meterCall({ ...base, byok: true })).toBe("memory");
    expect(await spendSince("u1", 0)).toBe(0);
  });
});

describe("parseVertical", () => {
  it("accepts known verticals and falls back otherwise", () => {
    expect(parseVertical("learn")).toBe("learn");
    expect(parseVertical("nope")).toBe("develop");
    expect(parseVertical(undefined, "research")).toBe("research");
  });
});
