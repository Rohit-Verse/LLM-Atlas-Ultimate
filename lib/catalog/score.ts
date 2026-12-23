import type { CatalogModel } from "./types";

/**
 * How capable a model is: one scale, measured by one independent party.
 *
 * The scale is the Artificial Analysis Intelligence Index. Atlas used to blend
 * it with makers' own test results and arena points, which put a model with 65
 * on the independent index below models showing 110 of something else. No model
 * in the catalogue carries both kinds of number, so there is no honest way to
 * convert one into the other: a model without an index is "Not rated".
 */
export const SCORE_SOURCE = {
  name: "Artificial Analysis",
  url: "https://artificialanalysis.ai/leaderboards/models",
} as const;

export const NOT_RATED = "Not rated";

type Scored = Pick<CatalogModel, "benchmarks">;

export function modelScore(m: Scored): number | undefined {
  const s = m.benchmarks.find((b) => b.key === "aa-intelligence")?.score;
  return s === undefined ? undefined : Math.round(s);
}

export const scoreLabel = (m: Scored): string => String(modelScore(m) ?? NOT_RATED);

/**
 * One number that puts models in order, strongest first: the rated ones by
 * score, then the unrated ones by how new they are. For sorting only, never
 * for showing.
 */
export function strength(m: Pick<CatalogModel, "benchmarks" | "releaseDate">): number {
  const score = m.benchmarks.find((b) => b.key === "aa-intelligence")?.score;
  const born = Date.parse(m.releaseDate);
  // Dates of this century come out between 0 and 1.
  const recency = Number.isFinite(born) ? Math.max(0, born) / 1e13 : 0;
  return score === undefined ? recency : 1 + score + recency / 100;
}

/** For `sort`: strongest first. */
export const byStrength = (
  a: Pick<CatalogModel, "benchmarks" | "releaseDate">,
  b: Pick<CatalogModel, "benchmarks" | "releaseDate">,
): number => strength(b) - strength(a);
