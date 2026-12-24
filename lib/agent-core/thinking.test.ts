import { describe, expect, it } from "vitest";
import { THINKING, thinkingTokens } from "./thinking";

describe("how long a model may think", () => {
  it("goes by the kind of work", () => {
    expect(thinkingTokens("building")).toBe(THINKING.building);
    expect(thinkingTokens("building")!).toBeLessThan(thinkingTokens("answering")!);
  });

  it("goes by what somebody chose, when they did", () => {
    expect(thinkingTokens("answering", "low")!).toBeLessThan(THINKING.answering);
    expect(thinkingTokens("building", "medium")!).toBeGreaterThan(THINKING.answering);
    expect(thinkingTokens("building", "high")).toBeUndefined();
    // "A little" is never more than what the work gets anyway.
    expect(thinkingTokens("aside", "low")).toBe(THINKING.aside);
  });
});
