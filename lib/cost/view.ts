/** What the Cost page shows: which models it starts with, and which would do for less. */

import { blendedPrice, isSelectable, modelScore, type CatalogModel } from "@/lib/catalog";
import { bestForPrice, onMap, ordered } from "@/lib/models/view";
import { apiMonthlyCost, type Workload } from "./engine";

export const monthly = (m: CatalogModel, w: Workload): number => apiMonthlyCost(m, w).total;

/** Two figures are as exact as a guess about next month can be. */
export const rounded = (n: number): number => Number(n.toPrecision(2));

/** The best at each price, thinned out, and the strongest few. */
export function startWith(models: readonly CatalogModel[], most = 12): CatalogModel[] {
  const line = bestForPrice(models);
  // Before the first sync nothing is rated: the newest that have a price.
  if (!line.length) return ordered(models.filter((m) => isSelectable(m) && blendedPrice(m) > 0), "release").slice(0, most);
  const strongest = ordered(onMap(models), "intelligence").slice(0, 4);
  const room = Math.max(1, most - strongest.length);
  const step = Math.max(1, line.length / room);
  const thin = line.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step));
  return [...new Set([...thin, ...strongest])];
}

/** How many points fewer still do the same work, as far as a score can say. */
const NEAR = 12;

/** The best model near this one that costs clearly less. */
export function cheaperThan(m: CatalogModel, models: readonly CatalogModel[], w: Workload): CatalogModel | undefined {
  const score = modelScore(m);
  if (score === undefined) return undefined;
  return onMap(models)
    .filter((x) => x.id !== m.id && modelScore(x)! >= score - NEAR && monthly(x, w) < monthly(m, w) * 0.7)
    .sort((a, b) => modelScore(b)! - modelScore(a)! || monthly(a, w) - monthly(b, w))[0];
}

export function asCsv(models: readonly CatalogModel[], w: Workload): string {
  const cell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = models.map((m) => {
    const c = apiMonthlyCost(m, w);
    return [cell(m.name), cell(m.provider), m.license === "open" ? "yes" : "no", c.input.toFixed(2), c.output.toFixed(2), c.total.toFixed(2), c.per1kRequests.toFixed(4)].join(",");
  });
  return ["Model,Maker,Open,Input a month in $,Output a month in $,A month in $,1000 questions in $", ...rows].join("\n");
}
