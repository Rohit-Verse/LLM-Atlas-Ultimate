/** What the Models page shows: which models, in which order, and which are worth their price. */

import { blendedPrice, getBenchmark, isSelectable, modelAccess, modelScore, producesImages, strength, type CatalogModel } from "@/lib/catalog";
import { modelAvailability, type RouteEnv } from "@/lib/catalog/availability";

export type SortKey = "intelligence" | "price" | "context" | "release" | "arena" | "name";

export interface Filters {
  search: string;
  access: "all" | "free" | "byok";
  license: "all" | "open" | "proprietary";
  /** Can be given pictures. */
  vision: boolean;
  /** Can make pictures. */
  draws: boolean;
  reasoning: boolean;
  tools: boolean;
  caching: boolean;
  /** Tokens it must be able to read at once. */
  minContext: number;
  /** Dollars per million tokens, three parts input to one part output. Null is no limit. */
  maxPrice: number | null;
  makers: string[];
  /** Models the providers have stopped serving. */
  retired: boolean;
}

export const ANY: Filters = {
  search: "",
  access: "all",
  license: "all",
  vision: false,
  draws: false,
  reasoning: false,
  tools: false,
  caching: false,
  minContext: 0,
  maxPrice: null,
  makers: [],
  retired: false,
};

/** Where the price slider can stop. One past the last is no limit. */
export const PRICES = [0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20];

/**
 * Whether it runs here without paying. Until the server has said which
 * providers it can reach, whether it could for anybody.
 */
export const freeHere = (m: CatalogModel, env: RouteEnv | null): boolean =>
  env ? modelAvailability(m, env).kind === "free" : modelAccess(m) === "free";

export function fits(m: CatalogModel, f: Filters, env: RouteEnv | null): boolean {
  if (m.status === "deprecated" && !f.retired) return false;
  if (f.access !== "all" && freeHere(m, env) !== (f.access === "free")) return false;
  if (f.license !== "all" && m.license !== f.license) return false;
  if (f.makers.length && !f.makers.includes(m.provider)) return false;
  if (f.vision && !m.modalities.includes("vision")) return false;
  if (f.draws && !producesImages(m)) return false;
  if (f.reasoning && !m.capabilities.reasoning) return false;
  if (f.tools && !m.capabilities.toolUse) return false;
  if (f.caching && !m.capabilities.caching) return false;
  if (m.contextWindow < f.minContext) return false;
  // One that is not out yet has no price to be under a limit.
  if (f.maxPrice !== null && (m.status === "upcoming" || blendedPrice(m) > f.maxPrice)) return false;
  const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const said = [m.name, m.provider, ...(m.tags ?? [])].join(" ").toLowerCase();
  return words.every((w) => said.includes(w));
}

/** The conditions in the "More" menu that are set. The ones on the page show themselves. */
export const hiddenFilters = (f: Filters): number =>
  [f.draws, f.reasoning, f.tools, f.caching, f.minContext > 0, f.retired, f.access === "byok", f.license === "proprietary"].filter(Boolean).length + f.makers.length;

/** The way round one means when one picks it. */
export const FIRST_WAY: Record<SortKey, "up" | "down"> = { intelligence: "down", price: "up", context: "down", release: "down", arena: "down", name: "up" };

export function ordered(list: readonly CatalogModel[], key: SortKey, way: "up" | "down" = FIRST_WAY[key]): CatalogModel[] {
  const turn = way === "up" ? 1 : -1;
  const of = (m: CatalogModel): number | string | undefined => {
    switch (key) {
      case "intelligence":
        return modelScore(m) === undefined ? undefined : strength(m);
      case "price":
        return m.status === "upcoming" ? undefined : blendedPrice(m);
      case "context":
        return m.contextWindow;
      case "release":
        return Date.parse(m.releaseDate) || undefined;
      case "arena":
        return getBenchmark(m, "arena");
      case "name":
        return m.name.toLowerCase();
    }
  };
  return [...list].sort((a, b) => {
    const x = of(a);
    const y = of(b);
    // What has no value goes last, whichever way round.
    if (x === undefined || y === undefined) return x === y ? strength(b) - strength(a) : x === undefined ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : 0) * turn || strength(b) - strength(a);
  });
}

/** Models that can stand on the map: rated, and with a price. */
export const onMap = (list: readonly CatalogModel[]): CatalogModel[] => list.filter((m) => isSelectable(m) && modelScore(m) !== undefined && blendedPrice(m) > 0);

/** From cheap to dear, each model that is better than every cheaper one. */
export function bestForPrice(list: readonly CatalogModel[]): CatalogModel[] {
  let best = -Infinity;
  return onMap(list)
    .sort((a, b) => blendedPrice(a) - blendedPrice(b) || modelScore(b)! - modelScore(a)!)
    .filter((m) => modelScore(m)! > best && ((best = modelScore(m)!), true));
}

/** By date, each model that was better than all before it. */
export function bestSoFar(list: readonly CatalogModel[]): CatalogModel[] {
  let best = -Infinity;
  return list
    .filter((m) => modelScore(m) !== undefined && Number.isFinite(Date.parse(m.releaseDate)))
    .sort((a, b) => Date.parse(a.releaseDate) - Date.parse(b.releaseDate) || modelScore(b)! - modelScore(a)!)
    .filter((m) => modelScore(m)! > best && ((best = modelScore(m)!), true));
}

/** How many points fewer still count as close. */
export const CLOSE = 4;

/** Models nearly as good and clearly cheaper, the cheapest first. */
export function closeForLess(m: CatalogModel, list: readonly CatalogModel[], limit = 5): CatalogModel[] {
  const score = modelScore(m);
  if (score === undefined) return [];
  return onMap(list)
    .filter((x) => x.id !== m.id && modelScore(x)! >= score - CLOSE && blendedPrice(x) < blendedPrice(m) * 0.92)
    .sort((a, b) => blendedPrice(a) - blendedPrice(b))
    .slice(0, limit);
}

const DAY = { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" } as const;
const MONTH = { month: "short", year: "numeric", timeZone: "UTC" } as const;

/** A date as it is read: "9 Aug 2026", or only the month. */
export function dated(iso: string, style: "day" | "month" = "day"): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", style === "day" ? DAY : MONTH) : "Not stated";
}
