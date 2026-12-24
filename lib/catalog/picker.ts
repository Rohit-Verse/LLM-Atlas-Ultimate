import { getModelById } from "./index";
import { isSelectable } from "./stats";
import { modelAvailability, type RouteEnv } from "./availability";
import { browseModels, SEARCH_LIMIT, type BrowseRow } from "./search";
import type { CatalogModel } from "./types";
import { AUTO_FREE_MODEL_ID } from "./agent-tier";

/**
 * What every model list in Atlas offers, and in which order.
 *
 *   1. "Best free model", which picks by itself.
 *   2. What was used lately and is not in the lists under it.
 *   3. What runs here for free, strongest first.
 *   4. What runs on the person's own key, strongest first.
 *
 * The lists are short, because typing finds the rest and "All models" shows
 * it. A model no connected provider can serve, or one the sync has retired, is
 * in none of them.
 *
 * Every verdict comes from `modelAvailability`, which the server routes on
 * too: a list that says "free" and a server that then asks for money is what
 * this file exists to make impossible.
 */

/** Rows of each list before anything is typed. */
export const FREE_LIMIT = 5;
export const OWN_LIMIT = 7;
export const RECENT_LIMIT = 3;

export interface PickerCapabilities {
  tools?: boolean;
  vision?: boolean;
  reasoning?: boolean;
}

export interface PickerOptions {
  query?: string;
  recentIds?: readonly string[];
  /** Capability requirements, all of which must hold. */
  require?: PickerCapabilities;
  /** Ids to omit: what a multi-select picker has already chosen. */
  exclude?: readonly string[];
}

export interface PickerSections {
  /**
   * "Best free model", when the models behind it are free here. Not in `free`:
   * it is not a model of the catalogue, and is not counted as one.
   */
  auto?: BrowseRow;
  recent: BrowseRow[];
  /** Runs at no cost right now. */
  free: BrowseRow[];
  /** Billed to a key of the person's own, connected or not. */
  own: BrowseRow[];
  counts: {
    /** What this picker would offer in each, after `require` and `exclude` and before the limits. */
    free: number;
    own: number;
    /** Every model that can be called, whatever was asked for. */
    total: number;
  };
}

const EMPTY: PickerSections = { recent: [], free: [], own: [], counts: { free: 0, own: 0, total: 0 } };

function meetsRequirements(m: CatalogModel, require: PickerCapabilities): boolean {
  if (require.tools && !m.capabilities.toolUse) return false;
  if (require.vision && !m.modalities.includes("vision")) return false;
  if (require.reasoning && !m.capabilities.reasoning) return false;
  return true;
}

/**
 * The lists, for one environment and one query.
 *
 * Empty for a null `env`: until the server has said which providers have a key,
 * "free" would be a guess.
 */
export function pickerSections(env: RouteEnv | null, options: PickerOptions = {}): PickerSections {
  if (!env) return EMPTY;
  const { recentIds = [], require = {}, exclude = [] } = options;
  const q = options.query?.trim() ?? "";

  const { rows, counts } = browseModels(env, { query: q, ...require });
  const left = rows.filter((r) => !exclude.includes(r.model.id));
  const freeAll = left.filter((r) => r.availability.kind === "free");
  const ownAll = left.filter((r) => r.availability.kind === "your_key" || r.availability.kind === "needs_key");
  const free = freeAll.slice(0, q ? SEARCH_LIMIT : FREE_LIMIT);
  const own = ownAll.slice(0, q ? SEARCH_LIMIT : OWN_LIMIT);

  // Somebody who types is not asking what they used before.
  const shown = new Set([...free, ...own].map((r) => r.model.id));
  const offered = [...freeAll, ...ownAll];
  const recent = q
    ? []
    : recentIds
        .flatMap((id) => (shown.has(id) ? [] : (offered.find((r) => r.model.id === id) ?? [])))
        .slice(0, RECENT_LIMIT);

  let auto: BrowseRow | undefined;
  const alias = getModelById(AUTO_FREE_MODEL_ID);
  if (alias && !exclude.includes(alias.id) && !require.vision && !require.reasoning) {
    const availability = modelAvailability(alias, env);
    if (availability.kind === "free" && (!q || "best free model auto".includes(q.toLowerCase()))) auto = { model: alias, availability };
  }

  return {
    ...(auto ? { auto } : {}),
    recent,
    free,
    own,
    counts: { free: freeAll.length, own: ownAll.length, total: counts.free + counts.your_key + counts.unavailable },
  };
}

/**
 * The first id in `candidates` this picker would actually offer, if any.
 *
 * Every surface holds persisted model ids, and a sync can retire any of them
 * between sessions. Rather than each one re-deriving "is this still pickable",
 * they ask here, so the answer is by construction the same one the picker's own
 * rows give.
 */
export function firstPickable(
  env: RouteEnv | null,
  candidates: readonly string[],
  require: PickerCapabilities = {},
): string | undefined {
  if (!env) return undefined;
  for (const id of candidates) {
    const model = getModelById(id);
    // `isSelectable` is the retirement gate the pickers apply; repeat it here
    // so a stored id for a model the sync deprecated is never revived.
    if (!model || !isSelectable(model) || !meetsRequirements(model, require)) continue;
    const { kind } = modelAvailability(model, env);
    if (kind === "free" || kind === "your_key" || kind === "needs_key") return id;
  }
  return undefined;
}
