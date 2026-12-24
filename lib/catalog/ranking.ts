import { modelAvailability, type RouteEnv } from "./availability";
import { allModels, blendedPrice, isSelectable, modelScore } from "./index";
import type { CatalogModel } from "./types";

/**
 * The best models under some conditions.
 *
 * One rule for every place that ranks: the independent score, and the cheaper
 * one first where two have the same. A model nobody has rated is left out, not
 * put last: there is nothing to rank it by.
 */
export interface RankingFilter {
  /** The most it may cost, in dollars per million tokens, three parts input to one part output. */
  maxPrice?: number | null;
  /** Only open weights, or only closed models. */
  license?: "open" | "proprietary" | null;
  /** Only what runs here without paying. Needs `env`. */
  freeHere?: boolean;
}

export function ratedModels(): CatalogModel[] {
  return allModels()
    .filter((m) => isSelectable(m) && modelScore(m) !== undefined)
    .sort((a, b) => modelScore(b)! - modelScore(a)! || blendedPrice(a) - blendedPrice(b) || (a.id < b.id ? -1 : 1));
}

export function bestModels(filter: RankingFilter, env?: RouteEnv | null, limit = 5): CatalogModel[] {
  return ratedModels()
    .filter(
      (m) =>
        (filter.maxPrice == null || blendedPrice(m) <= filter.maxPrice) &&
        (!filter.license || m.license === filter.license) &&
        (!filter.freeHere || (!!env && modelAvailability(m, env).kind === "free")),
    )
    .slice(0, limit);
}

/** Where a model stands among all rated ones, from 1. Undefined when it is not rated. */
export function rankOf(m: CatalogModel): { rank: number; of: number } | undefined {
  const rated = ratedModels();
  const at = rated.findIndex((r) => r.id === m.id);
  return at < 0 ? undefined : { rank: at + 1, of: rated.length };
}
