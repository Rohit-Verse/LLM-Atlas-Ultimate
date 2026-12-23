import { describe, expect, it } from "vitest";
import { agentGradeFreeModels } from "./agent-tier";
import { modelAvailability, type RouteEnv } from "./availability";
import { fallbackModelsFor } from "./fallback";
import { getModelById, routableModels } from "./index";

const env = { configured: ["nvidia", "openrouter"], userKeys: ["anthropic"], servePaid: false, freeCeilingPerM: 0 } as unknown as RouteEnv;

describe("fallbackModelsFor", () => {
  it("offers other free models to a run on a free one", () => {
    const [first] = agentGradeFreeModels(env);
    const next = fallbackModelsFor(first.id, env);
    expect(next.length).toBeGreaterThan(0);
    expect(next).not.toContain(first.id);
    for (const id of next) expect(modelAvailability(getModelById(id)!, env).kind).toBe("free");
  });

  it("never moves someone off a model they pay for", () => {
    const paid = routableModels().find((m) => modelAvailability(m, env).kind !== "free")!;
    expect(fallbackModelsFor(paid.id, env)).toEqual([]);
  });
});
