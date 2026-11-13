import { getModelById, intelligenceIndex, routableModels } from "./index";
import { modelAvailability, routeCost, type RouteEnv } from "./availability";
import { resolveModelIds } from "./resolve";
import type { CatalogModel, ModelRoute } from "./types";

// The agent-grade free tier.
//
// "Free" and "tool-capable" in the catalog are claims about a model. Whether it
// can drive an agent is a fact about a route, and the only way to learn it is to
// ask: call a tool, then use the result. `scripts/agent-probe.mjs` does exactly
// that through the app's own gateway, and the list below is its verdict.
//
// It is a preference order, not a guarantee, in the same sense as the lists in
// `./defaults`: every id is resolved against the live catalog and filtered by
// what the connected providers can serve for free right now, then topped up with
// the strongest remaining free tool-capable models. A model the daily sync
// retires simply drops out, and nothing here keeps a dead route alive — pinning
// a model past its own liveness is how a picker ends up offering a 404.

/** The id of the routed alias. Not a catalog row; see {@link autoFreeModel}. */
export const AUTO_FREE_MODEL_ID = "auto-free";

/**
 * Free models that passed all three probe checks (native call, tool result
 * used), ordered by capability with responsiveness as the tiebreak.
 *
 * Probed 2026-11-13 against NVIDIA NIM + OpenRouter. Re-run the probe and
 * re-order when the free catalog shifts.
 */
export const AGENT_GRADE_FREE: readonly string[] = [
  "nemotron-3-5-super-vl",
  "nemotron-3-ultra-550b",
  "glm-5-3-flash",
  "north-mini-code",
  "nemotron-3-5-lightning",
  "ernie-5-5-flash-preview",
];

/** Below this an agent's own tool transcript crowds out the task. */
const MIN_AGENT_CONTEXT = 32_000;

function suitsAgent(m: CatalogModel): boolean {
  return m.capabilities.toolUse && m.contextWindow >= MIN_AGENT_CONTEXT && m.status !== "deprecated";
}

/**
 * The free models an agent can run on here, best first.
 *
 * `env` decides "free": the same `modelAvailability` the pickers and the router
 * use, so this can never name a model that would answer 402.
 */
export function agentGradeFreeModels(env: RouteEnv, limit = 6): CatalogModel[] {
  const isFree = (m: CatalogModel) => modelAvailability(m, env).kind === "free";
  const out: CatalogModel[] = [];
  const taken = new Set<string>();

  for (const id of resolveModelIds(AGENT_GRADE_FREE)) {
    const m = getModelById(id);
    if (m && !taken.has(m.id) && isFree(m)) {
      out.push(m);
      taken.add(m.id);
    }
  }

  if (out.length < limit) {
    const rest = routableModels()
      .filter((m) => !taken.has(m.id) && suitsAgent(m) && isFree(m))
      .slice()
      .sort((a, b) => intelligenceIndex(b) - intelligenceIndex(a));
    for (const m of rest) {
      if (out.length >= limit) break;
      out.push(m);
    }
  }
  return out.slice(0, limit);
}

/** The best single free agent model here, or `undefined` when nothing free is connected. */
export function bestAgentFreeModel(env: RouteEnv): CatalogModel | undefined {
  return agentGradeFreeModels(env, 1)[0];
}

export function isAutoFreeModel(id: string | null | undefined): boolean {
  return id === AUTO_FREE_MODEL_ID;
}

/**
 * "Auto (free)" as a model the UI can show.
 *
 * Synthesised, never stored: its routes are the tier's own free routes in tier
 * order, so `modelAvailability` treats it like any other model and reports it
 * free exactly when at least one tier model is. The router does not dial this
 * object — it expands the alias to the tier's real models so it can report which
 * one answered — but the two agree because both read the same list.
 *
 * Built without an env on purpose: it has to render before the browser knows
 * which providers are connected, and `modelAvailability` filters by env anyway.
 */
export function autoFreeModel(): CatalogModel | undefined {
  const members = resolveModelIds(AGENT_GRADE_FREE)
    .map((id) => getModelById(id))
    .filter((m): m is CatalogModel => !!m);
  const pool = members.length
    ? members
    : routableModels()
        .filter(suitsAgent)
        .slice()
        .sort((a, b) => intelligenceIndex(b) - intelligenceIndex(a))
        .slice(0, 6);

  const routes: ModelRoute[] = [];
  const seen = new Set<string>();
  const contributors: CatalogModel[] = [];
  for (const m of pool) {
    let contributed = false;
    for (const r of m.routes) {
      if (routeCost(r, m) !== "free") continue;
      const key = `${r.provider}:${r.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push(r);
      contributed = true;
    }
    if (contributed) contributors.push(m);
  }
  const lead = contributors[0];
  if (!lead) return undefined;

  return {
    ...lead,
    id: AUTO_FREE_MODEL_ID,
    name: "Auto (free)",
    provider: "Atlas",
    family: "auto",
    blurb:
      "Routes each request to the best free agent-capable model that is answering right now, and moves to the next one when a route stalls or is rate-limited.",
    // The floor of the pool, so nothing sized against this alias overflows the
    // smallest model it may be routed to.
    contextWindow: Math.min(...contributors.map((m) => m.contextWindow)),
    maxOutput: Math.min(...contributors.map((m) => m.maxOutput)),
    capabilities: { ...lead.capabilities, toolUse: true },
    // Every route kept above is free for its own model; a zero price keeps the
    // alias free under `routeCost`'s pricing rule as well.
    pricing: { ...lead.pricing, inputPerM: 0, outputPerM: 0 },
    benchmarks: [],
    routes,
    tags: ["auto", "free"],
  };
}
