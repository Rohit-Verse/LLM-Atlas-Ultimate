import { describe, expect, it } from "vitest";
import { PROVIDERS, PROVIDER_LIST, type ProviderMeta } from "./providers";
import { isEasyFreeLane, tierLabel, tierLimits, tierSummary } from "./free-tier-copy";

const meta = (over: Partial<ProviderMeta>): ProviderMeta =>
  ({ ...PROVIDERS.groq, ...over }) as ProviderMeta;

const withTier = (tier: ProviderMeta["freeTier"]) => meta({ freeTier: tier });

describe("tierLabel", () => {
  // The honesty rule, at the only place a user sees it.
  it("calls a recurring tier Free and a grant Credits", () => {
    expect(tierLabel(PROVIDERS.groq)).toBe("Free");
    expect(tierLabel(PROVIDERS.cerebras)).toBe("Credits");
  });

  it("calls a provider with no free tier Your key, not Paid", () => {
    // "Your key" says what the user must do; "Paid" only says no.
    expect(tierLabel(PROVIDERS.anthropic)).toBe("Your key");
    expect(tierLabel(PROVIDERS.openai)).toBe("Your key");
  });

  it("never labels a grant as free, whatever numbers it carries", () => {
    const generous = withTier({
      scope: { kind: "all" },
      quota: { kind: "grant", rpm: 999, rpd: 999_999, creditsUsd: 150 },
      signupUrl: "https://example.test",
      cardRequired: false,
    });
    expect(tierLabel(generous)).toBe("Credits");
  });
});

describe("tierLimits", () => {
  const said = (q: Partial<NonNullable<ProviderMeta["freeTier"]>["quota"]>) => tierLimits({ quota: { kind: "recurring", ...q } });

  it.each([
    [{ rpm: 20, rpd: 50 }, "20 requests a minute and 50 a day"],
    [{ rpd: 1000 }, "1,000 requests a day"],
    [{ rpm: 30, rpd: 1000, tpMonth: 1_000_000_000 }, "30 requests a minute, 1,000 a day and 1B tokens a month"],
    [{ rpm: 30, tpm: 30_000 }, "30 requests a minute"],
    [{ tpm: 30_000 }, "30,000 tokens a minute"],
    [{ tpMonth: 1_500_000 }, "1.5M tokens a month"],
    [{}, ""],
  ])("%o is %j", (quota, words) => {
    expect(said(quota)).toBe(words);
  });
});

describe("tierSummary", () => {
  it.each([
    // Whoever comes here from a paid model must not read that it is free.
    ["openrouter", "Its free models need no card: up to 20 requests a minute and 50 a day. The others are charged to your own account there."],
    ["groq", "Free, up to 30 requests a minute and 1,000 a day. No card is needed."],
    // A credit that runs out is never called free.
    ["cerebras", "$5 of credit for new accounts, then paid by use. A card is needed."],
    ["deepseek", "5M tokens for new accounts, then paid by use. No card is needed."],
    ["mistral", "Free, up to 60 requests a minute and 1B tokens a month. No card is needed. What you send may be used for training."],
    ["anthropic", "Not free: what you use is charged to your own account there."],
    // Nobody's key is involved in a model on the person's own computer.
    ["local", "Runs on your own computer. No key and no limits."],
  ] as const)("%s", (id, words) => {
    expect(tierSummary(PROVIDERS[id])).toBe(words);
  });

  it("calls the user's own computer free", () => {
    expect(tierLabel(PROVIDERS.local)).toBe("Free");
  });
});

describe("isEasyFreeLane", () => {
  it("accepts a recurring, cardless tier", () => {
    expect(isEasyFreeLane(PROVIDERS.groq)).toBe(true);
  });

  it("rejects a card-gated tier, which is not free in the sense users mean", () => {
    expect(isEasyFreeLane(PROVIDERS.cerebras)).toBe(false);
  });

  it("rejects providers with no tier at all", () => {
    expect(isEasyFreeLane(PROVIDERS.anthropic)).toBe(false);
  });
});

describe("every provider produces usable copy", () => {
  // Guards the table and this formatter drifting apart: a new provider with a
  // malformed tier would otherwise render an empty or nonsensical line.
  it("gives a non-empty summary and a valid label for all of them", () => {
    for (const p of PROVIDER_LIST) {
      expect(tierSummary(p).length).toBeGreaterThan(0);
      expect(["Free", "Credits", "Your key"]).toContain(tierLabel(p));
    }
  });

  it("says so wherever a card is needed, and never calls a credit free", () => {
    for (const p of PROVIDER_LIST) {
      if (p.freeTier?.cardRequired) expect(tierSummary(p)).toMatch(/A card is needed|need a card/);
      if (p.freeTier?.quota.kind === "grant") expect(tierSummary(p)).not.toMatch(/^Free/);
    }
  });
});
