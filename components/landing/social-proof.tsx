"use client";

import { AppLink as Link } from "@/components/nav/app-link";
import { ArrowRight, ChevronDown } from "lucide-react";
import { Reveal } from "@/components/motion/reveal";
import { CountUp } from "@/components/motion/count-up";
import type { BrandDepth } from "@/lib/catalog/hero-labels";

export interface CoverageData {
  /** Every distinct model brand in the live catalog, alphabetical. */
  brands: string[];
  /** Route providers the Atlas Router can reach. */
  providers: string[];
  /** Benchmark suite labels carried on catalog models. */
  benchmarks: string[];
  modelCount: number;
  /** Frontier models that need the visitor's own key. */
  byok: number;
  /** Models with open weights. */
  openWeights: number;
  /** Tracked but not released yet. */
  upcoming: number;
  /** Selectable models per brand, deepest first. */
  brandDepth: BrandDepth[];
  /** When the catalog behind these figures was last synced (ISO). */
  syncedAt?: string;
}

/** Brands drawn as bars; the rest sit behind a disclosure. */
const CHARTED = 14;

/**
 * What is actually in the box.
 *
 * Everything here comes off the same catalog snapshot the rest of the page
 * reads, so the section cannot claim coverage the product does not have. (It
 * once carried hardcoded GitHub stars and testimonials from personas that did
 * not exist.)
 *
 * The brand list used to be 57 identical pills, where a one-model vendor
 * weighed exactly as much as a lab with seventy. It is a chart now: brands
 * ranked by how many models the catalog carries, each bar split by the
 * product-wide convention (open weights in `accent`, proprietary in `action`),
 * with the totals as the chart's legend instead of four floating stat cards.
 */
export function SocialProof({ coverage }: { coverage: CoverageData }) {
  const proprietary = Math.max(0, coverage.modelCount - coverage.openWeights);
  const charted = coverage.brandDepth.slice(0, CHARTED);
  const rest = coverage.brandDepth.slice(CHARTED);
  const deepest = Math.max(1, charted[0]?.models ?? 1);
  const synced = syncedLabel(coverage.syncedAt);

  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
      <Reveal className="mb-10 max-w-2xl">
        <p className="text-sm font-medium text-muted-foreground">Coverage</p>
        <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          What the map <span className="italic">actually</span> covers
        </h2>
        <p className="mt-4 text-pretty text-muted-foreground">
          Every figure here is read from the live catalog, which re-syncs with the
          providers every day. Every benchmark score on a model carries its source
          and the date it was measured.
        </p>
      </Reveal>

      <Reveal className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
        {/* Brands, by depth */}
        <div className="rounded-2xl border border-border bg-surface/50 p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="font-display text-xl font-semibold tracking-tight">
              <CountUp value={coverage.brands.length} /> brands, by depth
            </h3>
            <p className="text-xs text-muted-foreground">
              <CountUp value={coverage.modelCount} /> models, one schema
              {synced && <span className="text-faint"> · synced {synced}</span>}
            </p>
          </div>

          {/* The legend carries the totals, so the figures explain the chart. */}
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <LegendFigure swatch="bg-accent" value={coverage.openWeights} label="open weights" />
            <LegendFigure swatch="bg-action" value={proprietary} label="proprietary" />
            <LegendFigure value={coverage.byok} label="run on your own key" />
            {coverage.upcoming > 0 && (
              <LegendFigure value={coverage.upcoming} label="tracked pre-release" />
            )}
          </dl>

          <ol className="mt-6 space-y-2.5" aria-label="Models per brand">
            {charted.map((b) => (
              <li
                key={b.name}
                className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_2.5rem] items-center gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3rem]"
              >
                <span className="truncate text-sm" title={b.name}>
                  {b.name}
                </span>
                <span aria-hidden className="flex h-2 min-w-0">
                  <span
                    className="flex h-full overflow-hidden rounded-full"
                    style={{ width: `${Math.max(2, (b.models / deepest) * 100)}%` }}
                  >
                    <span className="h-full bg-accent" style={{ width: `${(b.open / b.models) * 100}%` }} />
                    <span className="h-full flex-1 bg-action" />
                  </span>
                </span>
                <span className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                  {b.models}
                  <span className="sr-only">
                    {" "}
                    models, {b.open} with open weights
                  </span>
                </span>
              </li>
            ))}
          </ol>

          {rest.length > 0 && (
            <details className="group mt-5 border-t border-border pt-4">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
                {rest.length} more brands
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <p className="mt-3 text-pretty text-sm leading-relaxed text-muted-foreground">
                {rest.map((b, i) => (
                  <span key={b.name}>
                    <span className="whitespace-nowrap">
                      {b.name} <span className="font-mono text-xs text-faint">{b.models}</span>
                    </span>
                    {i < rest.length - 1 ? ", " : ""}
                  </span>
                ))}
              </p>
            </details>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <Panel
            title={`${coverage.providers.length} route providers`}
            note="One OpenAI-compatible endpoint in front of all of them."
            items={coverage.providers}
          />
          <Panel
            title={`${coverage.benchmarks.length} benchmark suites`}
            note="Each score linked to its source and dated."
            items={coverage.benchmarks}
          />
        </div>
      </Reveal>

      <Reveal className="mt-8">
        <Link
          href="/models"
          className="group inline-flex items-center gap-2 text-sm font-medium text-action hover:underline"
        >
          Check every number on the leaderboard
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </Reveal>
    </section>
  );
}

function LegendFigure({ swatch, value, label }: { swatch?: string; value: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      {swatch ? (
        <span aria-hidden className={`size-2.5 rounded-sm ${swatch}`} />
      ) : null}
      <dt className="sr-only">{label}</dt>
      <dd className="text-muted-foreground">
        <span className="font-mono font-semibold text-foreground">
          <CountUp value={value} />
        </span>{" "}
        {label}
      </dd>
    </div>
  );
}

function Panel({ title, note, items }: { title: string; note: string; items: string[] }) {
  return (
    <div className="rounded-2xl border border-border bg-surface/50 p-5">
      <h3 className="font-display text-lg font-semibold tracking-tight">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
      <ul className="mt-4 flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li
            key={item}
            className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground"
          >
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "16 Dec 2026", fixed to UTC so server and client render the same string. */
function syncedLabel(iso?: string): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  // The bundled baseline carries the epoch, which is not a sync.
  if (!Number.isFinite(t) || t < Date.parse("2020-01-01")) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(t);
}
