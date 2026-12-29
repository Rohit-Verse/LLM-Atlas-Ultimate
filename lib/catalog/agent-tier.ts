import { byStrength, getModelById, routableModels } from "./index";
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
 * Free models that call a tool and use its result, in the order to ask them.
 *
 * Quickest to answer first, because a free model that takes a minute to start
 * is no use to somebody waiting. Measured on NVIDIA on 2026-12-30, three files
 * written with a tool by each: Super VL 2.7 to 3.9 s, Lightning 2.7 to 5.7 s,
 * Nano Omni 4.4 to 6.7 s, Inkling 2 Mini 1.7 to 12.3 s and one refusal. The
 * others are stronger and were too busy to start within 45 s; they are asked
 * when the first cannot answer.
 *
 * Re-run `scripts/agent-probe.mjs` and re-order when the free catalog shifts.
 */
export const AGENT_GRADE_FREE: readonly string[] = [
  "nemotron-3-5-super-vl",
  "nemotron-3-5-lightning",
  "nemotron-3-nano-omni-30b-a3b-reasoning",
  "inkling-2-mini",
  "inkling-2-small",
  "glm-5-3-flash",
  "kimi-k3-1-pro",
  "qwen4-35b-a3b",
];

/**
 * How well they write the languages of India, tried on 2026-12-29 in Hindi,
 * Bengali, Tamil, Telugu and Marathi. The first are good at it. The last mix in
 * words and letters of other languages, and only answer when nobody else does.
 */
const GOOD_AT_INDIAN: readonly string[] = ["nemotron-3-5-super-vl", "inkling-2-mini", "flint-v1-1"];
const POOR_AT_INDIAN: readonly string[] = ["nemotron-3-5-lightning", "nemotron-3-nano-omni-30b-a3b-reasoning"];

/** The same models, in the order to ask them a question in one of those languages. */
export function goodAtIndianFirst<T extends { id: string }>(models: readonly T[]): T[] {
  const rank = (id: string) => (GOOD_AT_INDIAN.includes(id) ? GOOD_AT_INDIAN.indexOf(id) : POOR_AT_INDIAN.includes(id) ? 99 : 50);
  return models.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m.id) - rank(b.m.id) || a.i - b.i).map((x) => x.m);
}

/** How many models stand behind the alias, and may stand in for a silent one. */
export const TIER_SIZE = 6;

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
 *
 * `can` says what the work asks for besides, such as seeing pictures. It is
 * asked before the list is cut to its length: of the first six models only two
 * may be able to do it, and the seventh is the one that answers.
 */
export function agentGradeFreeModels(env: RouteEnv, limit = TIER_SIZE, can: (m: CatalogModel) => boolean = () => true): CatalogModel[] {
  const isFree = (m: CatalogModel) => modelAvailability(m, env).kind === "free" && can(m);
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
      .sort(byStrength);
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
 * "Best free model" as a model the UI can show.
 *
 * Synthesised, never stored. Its routes are the free routes of every model that
 * could answer for it, the probed ones first, so `modelAvailability` treats it
 * like any other model and calls it free exactly when something behind it is.
 * The router does not dial this object: it expands the alias to real models, and
 * the reply says which one answered.
 *
 * Built without an env on purpose: it has to render before the browser knows
 * which providers are connected, and `modelAvailability` filters by env anyway.
 */
export function autoFreeModel(): CatalogModel | undefined {
  const freeRoutes = (m: CatalogModel) => m.routes.filter((r) => routeCost(r, m) === "free");
  const probed = resolveModelIds(AGENT_GRADE_FREE)
    .map((id) => getModelById(id))
    .filter((m): m is CatalogModel => !!m);
  const others = routableModels()
    .filter((m) => suitsAgent(m) && !probed.includes(m))
    .sort(byStrength);
  const pool = [...probed, ...others].filter((m) => freeRoutes(m).length > 0);
  const lead = pool[0];
  if (!lead) return undefined;

  const routes = new Map<string, ModelRoute>();
  for (const m of pool) for (const r of freeRoutes(m)) if (!routes.has(`${r.provider}:${r.model}`)) routes.set(`${r.provider}:${r.model}`, r);
  // The ones that are really asked. Nothing sized against the alias may
  // overflow the smallest of them.
  const asked = pool.slice(0, TIER_SIZE);

  return {
    ...lead,
    id: AUTO_FREE_MODEL_ID,
    name: "Best free model",
    provider: "Atlas",
    family: "auto",
    blurb: "Asks the free model that answers quickest right now, and the next one when it stays silent. Every reply says who answered.",
    contextWindow: Math.min(...asked.map((m) => m.contextWindow)),
    maxOutput: Math.min(...asked.map((m) => m.maxOutput)),
    capabilities: { ...lead.capabilities, toolUse: true },
    // Every route above is free for its own model; a zero price keeps the alias
    // free under `routeCost`'s pricing rule as well.
    pricing: { ...lead.pricing, inputPerM: 0, outputPerM: 0 },
    benchmarks: [],
    routes: [...routes.values()],
    tags: ["auto", "free"],
  };
}
