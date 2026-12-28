import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeModel, makeSnapshot } from "./__fixtures__/snapshots";
import { installSnapshot, resetSnapshot } from "./snapshot";
import { getModelById, routableModels } from "./index";
import { modelAvailability, type RouteEnv } from "./availability";
import {
  AGENT_GRADE_FREE,
  AUTO_FREE_MODEL_ID,
  agentGradeFreeModels,
  autoFreeModel,
  bestAgentFreeModel,
  goodAtIndianFirst,
} from "./agent-tier";

const TOOLS = { toolUse: true, structuredOutput: false, reasoning: false, caching: false };
const [FIRST, SECOND] = AGENT_GRADE_FREE;

const first = makeModel({
  id: FIRST,
  capabilities: TOOLS,
  contextWindow: 200_000,
  maxOutput: 16_000,
  routes: [
    { provider: "openrouter", model: `x/${FIRST}:free` },
    { provider: "openrouter", model: `x/${FIRST}` },
  ],
  pricing: { inputPerM: 1, outputPerM: 2, effectiveFrom: "2026-01-01" },
});
const second = makeModel({
  id: SECOND,
  capabilities: TOOLS,
  contextWindow: 100_000,
  maxOutput: 8_000,
  routes: [{ provider: "nvidia", model: `y/${SECOND}` }],
  pricing: { inputPerM: 3, outputPerM: 4, effectiveFrom: "2026-01-01" },
});
/** Free and tool-capable, but never probed: only reachable as a top-up. */
const stranger = makeModel({
  id: "stranger",
  capabilities: TOOLS,
  contextWindow: 64_000,
  routes: [{ provider: "nvidia", model: "z/stranger" }],
});
const noTools = makeModel({ id: "no-tools", routes: [{ provider: "nvidia", model: "z/no-tools" }] });
const tiny = makeModel({
  id: "tiny",
  capabilities: TOOLS,
  contextWindow: 8_000,
  routes: [{ provider: "nvidia", model: "z/tiny" }],
});
const paid = makeModel({
  id: "paid",
  license: "proprietary",
  capabilities: TOOLS,
  contextWindow: 200_000,
  routes: [{ provider: "openrouter", model: "z/paid" }],
  pricing: { inputPerM: 5, outputPerM: 15, effectiveFrom: "2026-01-01" },
});

const BOTH: RouteEnv = { configured: ["nvidia", "openrouter"] };
const NVIDIA_ONLY: RouteEnv = { configured: ["nvidia"] };

beforeEach(() => {
  resetSnapshot();
  installSnapshot(makeSnapshot([paid, tiny, noTools, stranger, second, first]));
});
afterEach(() => resetSnapshot());

describe("agentGradeFreeModels", () => {
  it("leads with the probed models, in tier order rather than catalog order", () => {
    expect(agentGradeFreeModels(BOTH).map((m) => m.id).slice(0, 2)).toEqual([FIRST, SECOND]);
  });

  it("tops up with free tool-capable models, and never with unsuitable ones", () => {
    const ids = agentGradeFreeModels(BOTH).map((m) => m.id);
    expect(ids).toContain("stranger");
    expect(ids).not.toContain("no-tools");
    expect(ids).not.toContain("tiny");
    expect(ids).not.toContain("paid");
  });

  it("only names models that are free on the providers actually connected", () => {
    const ids = agentGradeFreeModels(NVIDIA_ONLY).map((m) => m.id);
    expect(ids).not.toContain(FIRST);
    expect(ids[0]).toBe(SECOND);
    for (const id of ids) {
      expect(modelAvailability(getModelById(id)!, NVIDIA_ONLY).kind).toBe("free");
    }
  });

  it("is empty, not a guess, when nothing free is connected", () => {
    expect(agentGradeFreeModels({ configured: [] })).toEqual([]);
    expect(bestAgentFreeModel({ configured: [] })).toBeUndefined();
  });

  it("drops a tier model the catalog no longer has", () => {
    resetSnapshot();
    installSnapshot(makeSnapshot([second, stranger]));
    expect(agentGradeFreeModels(BOTH).map((m) => m.id)).toEqual([SECOND, "stranger"]);
  });

  it("respects the limit", () => {
    expect(agentGradeFreeModels(BOTH, 1).map((m) => m.id)).toEqual([FIRST]);
  });
});

describe("autoFreeModel", () => {
  it("resolves through getModelById without being a catalog row", () => {
    const auto = getModelById(AUTO_FREE_MODEL_ID);
    expect(auto?.name).toBe("Best free model");
    expect(routableModels().some((m) => m.id === AUTO_FREE_MODEL_ID)).toBe(false);
  });

  it("carries the free routes of every model that may answer, the probed ones first", () => {
    expect(autoFreeModel()!.routes).toEqual([
      { provider: "openrouter", model: `x/${FIRST}:free` },
      { provider: "nvidia", model: `y/${SECOND}` },
      { provider: "nvidia", model: "z/stranger" },
    ]);
  });

  it("is free exactly when a tier model is", () => {
    const auto = getModelById(AUTO_FREE_MODEL_ID)!;
    expect(modelAvailability(auto, BOTH).kind).toBe("free");
    expect(modelAvailability(auto, NVIDIA_ONLY).kind).toBe("free");
    expect(modelAvailability(auto, { configured: [] }).kind).not.toBe("free");
  });

  it("sizes itself to the smallest model it may be routed to", () => {
    const auto = autoFreeModel()!;
    expect(auto.contextWindow).toBe(64_000);
    expect(auto.maxOutput).toBe(8_000);
    expect(auto.capabilities.toolUse).toBe(true);
  });

  it("follows the snapshot rather than caching across it", () => {
    resetSnapshot();
    installSnapshot(makeSnapshot([second]));
    expect(getModelById(AUTO_FREE_MODEL_ID)!.routes).toEqual([{ provider: "nvidia", model: `y/${SECOND}` }]);
  });

  it("does not exist when the catalog has no free agent model at all", () => {
    resetSnapshot();
    installSnapshot(makeSnapshot([paid]));
    expect(getModelById(AUTO_FREE_MODEL_ID)).toBeUndefined();
  });
});

describe("who is asked in a language of India", () => {
  it("puts those first who write it well, and last who mix it with others", () => {
    const ids = ["nemotron-3-5-lightning", "qwen4-35b-a3b", "inkling-2-mini", "nemotron-3-5-super-vl"].map((id) => ({ id }));
    expect(goodAtIndianFirst(ids).map((m) => m.id)).toEqual(["nemotron-3-5-super-vl", "inkling-2-mini", "qwen4-35b-a3b", "nemotron-3-5-lightning"]);
  });
});
