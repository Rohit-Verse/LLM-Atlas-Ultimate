import { z } from "zod";
import { allModels, blendedPrice, getModelById, modelScore, SCORE_SOURCE } from "@/lib/catalog";
import { bestModels, rankOf, ratedModels } from "@/lib/catalog/ranking";
import { searchModels } from "@/lib/catalog/search";
import type { AnswerCard } from "@/lib/chat/blocks";
import { modelAvailability, type RouteEnv } from "@/lib/catalog/availability";
import { BENCHMARK_MAP } from "@/lib/catalog/benchmarks";
import type { CatalogModel } from "@/lib/catalog/types";

/**
 * The model catalog, as a tool.
 *
 * Thin over `lib/catalog/*` on purpose - every selector here is one the
 * leaderboard, the cost page and the model switcher already use, so the agent
 * and the UI cannot disagree about what the catalog says. Duplicating any of
 * this logic would be a second source of truth about prices.
 *
 * `availability` is the one command that is not a pure catalog read: it answers
 * "can *this user, right now* run it", which depends on which provider keys
 * exist. The environment is injected rather than read here, both so the tool
 * stays testable and because this module must not reach for a key.
 */

export const catalogToolSchema = z.object({
  command: z
    .enum(["rank", "search", "get", "compare", "availability"])
    .describe(
      "rank: the best models by independent score, optionally under a price, with open weights, or free here. Use it for every 'which model is best' question. search: find models by name or description. get: full detail for one model. compare: several models side by side. availability: whether the user can run them right now.",
    ),
  max_price: z.number().positive().max(1000).optional().describe("For `rank`: the most it may cost, in dollars per million tokens."),
  license: z.enum(["open", "proprietary"]).optional().describe("For `rank`: only open weights, or only closed models."),
  free_here: z.boolean().optional().describe("For `rank`: only models this person can run without paying."),
  search_query: z.string().max(200).optional().describe("For `search`."),
  model_ids: z
    .array(z.string().max(120))
    .max(8)
    .optional()
    .describe("Catalog model ids, for `get`, `compare` and `availability`."),
  max_results: z.number().int().min(1).max(20).default(8),
});

export type CatalogToolInput = z.output<typeof catalogToolSchema>;

export interface CatalogToolDeps {
  /** How the current user can reach providers. Absent means "cannot tell". */
  routeEnv?: RouteEnv;
}

export interface CatalogToolResult {
  content: string;
  isError?: boolean;
  card?: AnswerCard;
}

/** By its id, with or without the `model:` it has in the graph, or by the name people use. */
export function findModel(raw: string): CatalogModel | undefined {
  const id = raw.replace(/^model:/i, "").trim();
  return getModelById(id) ?? allModels().find((m) => m.name.toLowerCase() === id.toLowerCase());
}

export function runCatalogTool(
  input: CatalogToolInput,
  deps: CatalogToolDeps = {},
): CatalogToolResult {
  switch (input.command) {
    case "rank":
      return rankCommand(input, deps);
    case "search":
      return searchCommand(input);
    case "get":
      return getCommand(input);
    case "compare":
      return compareCommand(input);
    case "availability":
      return availabilityCommand(input, deps);
  }
}

function rankCommand(input: CatalogToolInput, deps: CatalogToolDeps): CatalogToolResult {
  if (input.free_here && !deps.routeEnv) {
    return { content: "Which models run free here is not known in this session. Rank without free_here, and say so.", isError: true };
  }
  const filter = { maxPrice: input.max_price, license: input.license, freeHere: input.free_here };
  const fitting = bestModels(filter, deps.routeEnv, Infinity);
  const found = fitting.slice(0, input.max_results);
  const asked = [
    input.license === "open" ? "open weights" : input.license === "proprietary" ? "closed" : "",
    input.free_here ? "free here" : "",
    input.max_price ? `up to $${input.max_price}/M` : "",
  ].filter(Boolean);
  if (!found.length) {
    return { content: `No rated model fits (${asked.join(", ")}). Say so; do not name one from memory.` };
  }
  return {
    content: [
      `The strongest ${found.length} of ${fitting.length} rated models${asked.length ? ` that fit (${asked.join(", ")})` : ""}. Scores: ${SCORE_SOURCE.name} Intelligence Index. Prices: per million tokens, three parts input to one part output.`,
      ...found.map((m, i) => `${i + 1}. ${m.name} (${m.id}) - score ${modelScore(m)}, $${blendedPrice(m).toFixed(2)}/M, ${m.provider}, ${m.license}`),
    ].join("\n"),
    card: { kind: "ranking", maxPrice: input.max_price ?? null, license: input.license ?? null, freeHere: !!input.free_here },
  };
}

function searchCommand(input: CatalogToolInput): CatalogToolResult {
  const q = input.search_query?.trim();
  // `search` with ids and no query is `get`, and the model that sends it is
  // asking a perfectly clear question. Refusing it cost a real answer: asked
  // which of two ticked models was cheaper, a model called `search` with
  // `model_ids`, got "needs a search_query", and concluded that one of them was
  // not in the catalog at all - from a tool holding its price.
  //
  // Only when the intent is unambiguous. Ids and no query mean one thing;
  // neither is still an error, because there is nothing to guess at.
  if (!q) {
    if (input.model_ids?.length) return getCommand(input);
    return {
      content: "`search` needs a search_query, or model_ids to look up directly.",
      isError: true,
    };
  }
  const found = searchModels(q, { limit: input.max_results });
  if (found.length === 0) {
    return {
      content: `No catalog model matches "${q}". Do not name a model that is not in the catalog - say nothing matched.`,
    };
  }
  return { content: found.map(oneLine).join("\n") };
}

function getCommand(input: CatalogToolInput): CatalogToolResult {
  const ids = input.model_ids ?? [];
  // The mirror of the case above: `get` with a name and no id is a search.
  if (ids.length === 0) {
    if (input.search_query?.trim()) return searchCommand(input);
    return { content: "`get` needs at least one model id.", isError: true };
  }
  const parts: string[] = [];
  const known: string[] = [];
  for (const id of ids.slice(0, input.max_results)) {
    const m = findModel(id);
    if (m) known.push(m.id);
    parts.push(m ? detail(m) : `${id}: not in the catalog.`);
  }
  // Several at once is a model reading up; `compare` is the one that shows them side by side.
  return { content: parts.join("\n\n"), card: known.length === 1 ? cardFor(known) : undefined };
}

function compareCommand(input: CatalogToolInput): CatalogToolResult {
  const ids = input.model_ids ?? [];
  if (ids.length < 2) return { content: "`compare` needs at least two model ids.", isError: true };

  const models = ids.map((id) => ({ id, model: findModel(id) }));
  const missing = models.filter((m) => !m.model).map((m) => m.id);
  const found = models.map((m) => m.model).filter((m): m is CatalogModel => Boolean(m));
  if (found.length === 0) return { content: `None of these are in the catalog: ${ids.join(", ")}.` };

  // Benchmarks only the models actually share: a column where one side is blank
  // reads as a zero, and a comparison against an absent measurement is the
  // classic way to state something false with real numbers.
  const shared = found
    .map((m) => new Set(m.benchmarks.map((b) => b.key)))
    .reduce((acc, keys) => new Set([...acc].filter((k) => keys.has(k))));

  const lines = found.map((m) => {
    const scores = [...shared]
      .map((k) => `${BENCHMARK_MAP[k]?.label ?? k} ${m.benchmarks.find((b) => b.key === k)?.score}`)
      .join(", ");
    return `${m.name} (${m.id}): $${m.pricing.inputPerM}/M in, $${m.pricing.outputPerM}/M out, ${m.contextWindow} context, ${m.license}, score ${standing(m)}${scores ? ` - ${scores}` : ""}`;
  });

  if (shared.size === 0) {
    lines.push("These models share no benchmark, so their scores are not comparable.");
  }
  if (missing.length) lines.push(`Not in the catalog: ${missing.join(", ")}.`);
  return { content: lines.join("\n"), card: cardFor(found.map((m) => m.id)) };
}

/** One model on its own, several side by side. */
const cardFor = (ids: string[]): AnswerCard | undefined =>
  ids.length > 1 ? { kind: "compare", ids: ids.slice(0, 6) } : ids[0] ? { kind: "model", id: ids[0] } : undefined;

function availabilityCommand(
  input: CatalogToolInput,
  deps: CatalogToolDeps,
): CatalogToolResult {
  const ids = input.model_ids ?? [];
  if (ids.length === 0) {
    return { content: "`availability` needs at least one model id.", isError: true };
  }
  if (!deps.routeEnv) {
    return {
      content:
        "Provider configuration is not visible from here, so availability cannot be answered. Say so rather than guessing which models the user can run.",
      isError: true,
    };
  }
  const lines = ids.slice(0, input.max_results).map((id) => {
    const m = findModel(id);
    if (!m) return `${id}: not in the catalog.`;
    const a = modelAvailability(m, deps.routeEnv!);
    switch (a.kind) {
      case "free":
        return `${m.name}: free to run here (via ${a.route.provider}).`;
      case "your_key":
        return `${m.name}: runnable, billed to the key in use (via ${a.route.provider}).`;
      case "needs_key":
        return `${m.name}: needs a provider key before it can run.`;
      default:
        return `${m.name}: cannot be run here (${a.reason}).`;
    }
  });
  return { content: lines.join("\n") };
}

/** The score with its place. Without the place a model says "not at the very top" about the one that is. */
function standing(m: CatalogModel): string {
  const score = modelScore(m);
  const place = rankOf(m);
  if (score === undefined) return "not rated";
  return place ? `${score}, ranked #${place.rank} among ${place.of} rated models` : String(score);
}

function oneLine(m: CatalogModel): string {
  return `${m.name} (${m.id}) - ${m.provider}, ${m.license}, $${blendedPrice(m).toFixed(2)}/M blended, ${m.contextWindow} context, score ${standing(m)}`;
}

function detail(m: CatalogModel): string {
  const caps = Object.entries(m.capabilities)
    .filter(([, on]) => on)
    .map(([k]) => k);
  const scores = m.benchmarks
    .map((b) => `${BENCHMARK_MAP[b.key]?.label ?? b.key} ${b.score} (${b.source}, ${b.measuredAt})`)
    .join("; ");
  const score = modelScore(m);
  return [
    `${m.name} (${m.id})`,
    `Brand: ${m.provider} - Family: ${m.family} - Licence: ${m.license} - Status: ${m.status}`,
    `Context: ${m.contextWindow}, max output ${m.maxOutput}`,
    `Price: $${m.pricing.inputPerM}/M in, $${m.pricing.outputPerM}/M out (effective ${m.pricing.effectiveFrom})`,
    `Modalities in: ${m.modalities.join(", ")}${m.outputModalities ? ` - out: ${m.outputModalities.join(", ")}` : ""}`,
    caps.length ? `Capabilities: ${caps.join(", ")}` : "Capabilities: none declared",
    scores ? `Benchmarks: ${scores}` : "Benchmarks: none recorded",
    score === undefined
      ? "Score: not rated. No independent index exists for it; the maker's own benchmark results are not comparable with one."
      : `Score: ${standing(m)} (${SCORE_SOURCE.name} Intelligence Index)`,
    m.routes.length
      ? `Routes: ${m.routes.map((r) => `${r.provider}/${r.model}`).join(", ")}`
      : "Routes: none - this model cannot be called",
    // Surfaced rather than hidden, following the catalog's own rule: a
    // heuristic context window must not be presented as a measurement.
    m.metaConfidence === "derived"
      ? "Note: this entry's metadata was reconstructed from the model id, not attested by the provider."
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
