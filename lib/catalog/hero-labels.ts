import { isSelectable } from "./stats";
import type { CatalogModel } from "./types";

// What the landing page draws from the live catalog: the model names in the
// hero constellation, and the per-brand depth chart in the Coverage section.
//
// Pure, and imported only by relative path, so vitest and the Playwright suite
// can both run it against the same catalog the page renders.

/**
 * Variant markers a provider appends to an otherwise identical model: a batch
 * tier, a trusted-execution build, a free route. On a star map they are the
 * same star.
 */
const VARIANT_SUFFIX = /\s*\((?:batch|tee|free|beta|preview|exacto|nitro|thinking)\)\s*$/i;

/**
 * Snapshot stamps and moving aliases: "Flash 1214", "Instruct 2507",
 * "2026-12-04", "20251001", "Pro Latest".
 */
const DATE_STAMP = /\s+(?:\d{4}-\d{2}-\d{2}|\d{8}|\d{6}|\d{4}|latest)$/i;

/** The name as it should read on the hero: variant markers and date stamps off. */
export function heroName(name: string): string {
  let out = name.trim();
  // Applied until stable: "Foo 2507 (batch)" has both.
  for (let i = 0; i < 3; i++) {
    const next = out.replace(VARIANT_SUFFIX, "").replace(DATE_STAMP, "").trim();
    if (next === out) break;
    out = next;
  }
  return out || name.trim();
}

function released(m: CatalogModel): number {
  const t = Date.parse(m.releaseDate);
  if (Number.isFinite(t)) return t;
  const a = Date.parse(m.addedAt ?? "");
  return Number.isFinite(a) ? a : Number.NaN;
}

/** Writes text: the hero is a map of language models, not of image generators. */
function emitsText(m: CatalogModel): boolean {
  return !m.outputModalities || m.outputModalities.includes("text");
}

export interface HeroLabelOptions {
  /** Defaults to the current time; tests pin it. */
  now?: number;
  /** How many names to return. The constellation shows at most ten. */
  count?: number;
  /**
   * A brand needs this many selectable models in the catalog before its newest
   * one leads the hero. 8 picks out the major labs on the live catalog
   * (OpenAI, Google, Anthropic, Alibaba, DeepSeek, NVIDIA, Mistral, ...); at 3,
   * a four-model tool-calling vendor led the sky. Keeps one-model vendors from crowding out the labs
   * whose releases people are actually looking for; they still fill any
   * remaining slots.
   */
  minBrandSize?: number;
}

/**
 * The newest notable models, for the hero constellation.
 *
 * 1. Newest model per established brand, newest brand first, so ten labels
 *    show ten different labs' latest releases rather than four variants of one.
 * 2. Then the next newest of anything, to fill the remaining slots.
 * 3. Then the hand-curated `trending` models, for a catalog too thin to fill
 *    the sky with recent releases (the bundled baseline before a first sync).
 *
 * Deterministic for a given catalog and day: ties break on the name.
 */
export function heroLabels(models: readonly CatalogModel[], options: HeroLabelOptions = {}): string[] {
  const { now = Date.now(), count = 10, minBrandSize = 8 } = options;

  const candidates = models.filter(
    (m) => isSelectable(m) && emitsText(m) && Number.isFinite(released(m)) && released(m) <= now,
  );

  const brandSize = new Map<string, number>();
  for (const m of candidates) brandSize.set(m.provider, (brandSize.get(m.provider) ?? 0) + 1);

  // Newest first, one entry per display name (the newest variant wins).
  const byRecency = [...candidates].sort(
    (a, b) => released(b) - released(a) || a.name.localeCompare(b.name),
  );
  const unique: { model: CatalogModel; label: string }[] = [];
  const seenNames = new Set<string>();
  for (const model of byRecency) {
    const label = heroName(model.name);
    const key = label.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    unique.push({ model, label });
  }

  const out: string[] = [];
  const taken = new Set<string>();
  const take = (label: string) => {
    if (out.length >= count || taken.has(label.toLowerCase())) return;
    taken.add(label.toLowerCase());
    out.push(label);
  };

  const brandsLed = new Set<string>();
  for (const { model, label } of unique) {
    if ((brandSize.get(model.provider) ?? 0) < minBrandSize) continue;
    if (brandsLed.has(model.provider)) continue;
    brandsLed.add(model.provider);
    take(label);
  }
  for (const { label } of unique) take(label);
  for (const m of models) if (m.trending && isSelectable(m)) take(heroName(m.name));

  return out;
}

export interface BrandDepth {
  name: string;
  /** Selectable models from this brand. */
  models: number;
  /** Of those, how many ship open weights. */
  open: number;
}

/** Selectable models per brand, deepest first, ties by name. */
export function brandDepth(models: readonly CatalogModel[]): BrandDepth[] {
  const map = new Map<string, BrandDepth>();
  for (const m of models) {
    if (!isSelectable(m)) continue;
    const row = map.get(m.provider) ?? { name: m.provider, models: 0, open: 0 };
    row.models += 1;
    if (m.license === "open") row.open += 1;
    map.set(m.provider, row);
  }
  return [...map.values()].sort((a, b) => b.models - a.models || a.name.localeCompare(b.name));
}
