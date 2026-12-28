"use client";

/** What a month of answers costs with each of a few models, at a volume the reader sets. */

import * as React from "react";
import { MakerMark } from "@/components/brand/maker-mark";
import { BarList } from "@/components/charts/bar-list";
import { useGo } from "@/components/workbench/use-go";
import { Slider } from "@/components/ui/slider";
import type { CatalogModel } from "@/lib/catalog";
import { modelHref } from "@/lib/catalog/links";
import { apiMonthlyCost } from "@/lib/cost/engine";
import { formatUSD } from "@/lib/utils";

/** The slider runs over powers of ten, from 10 questions a day to 100,000. */
const LOW = 1;
const HIGH = 5;
const STEP = 0.05;

/** Two figures are as exact as a guess about next month can be. */
const round = (n: number) => Number(n.toPrecision(2));

export function MonthCost({
  models,
  perDay: asked = 1000,
  input = 900,
  output = 350,
  cached = 0,
  chosen,
}: {
  models: readonly CatalogModel[];
  perDay?: number;
  /** Tokens in and out each time. */
  input?: number;
  output?: number;
  /** Part of the input that comes from a cache, 0 to 1. */
  cached?: number;
  /** The one the others are held against. */
  chosen?: string;
}) {
  const { go } = useGo();
  const label = React.useId();
  const [perDay, setPerDay] = React.useState(asked);
  const rows = models
    .map((m) => ({
      m,
      month: apiMonthlyCost(m, { requestsPerDay: perDay, avgInputTokens: input, avgOutputTokens: output, cachedRatio: cached, peakFactor: 1 }).total,
    }))
    .sort((a, b) => a.month - b.month);
  const said = perDay.toLocaleString("en-US");

  return (
    <>
      <div className="mb-1.5 flex items-center gap-3.5">
        <span id={label} className="shrink-0 font-medium">
          Questions a day
        </span>
        <Slider
          value={[Math.min(HIGH, Math.max(LOW, Math.log10(perDay)))]}
          min={LOW}
          max={HIGH}
          step={STEP}
          onValueChange={([v]) => setPerDay(round(10 ** v))}
          aria-labelledby={label}
          aria-valuetext={`${said} questions a day`}
        />
        <span className="tnum w-16 shrink-0 text-right font-medium">{said}</span>
      </div>
      <BarList
        label="Cost of a month"
        ranked={false}
        rows={rows.map(({ m, month }) => ({
          id: m.id,
          label: m.name,
          mark: <MakerMark maker={m.provider} size={18} />,
          value: month,
          shown: month > 0 && month < 0.01 ? "under 1 cent" : formatUSD(month),
          tone: chosen === undefined ? undefined : m.id === chosen ? "action" : "quiet",
          onClick: () => go(modelHref(m.id)),
        }))}
      />
      <p className="mt-2 text-pretty text-muted-foreground">
        A month of answers, with {input.toLocaleString("en-US")} tokens in and {output.toLocaleString("en-US")} out each time
        {cached > 0 && `, and ${Math.round(cached * 100)}% of the input from a cache`}.
      </p>
    </>
  );
}
