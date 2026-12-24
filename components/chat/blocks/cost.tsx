"use client";

/** What a month of answers costs, at a volume the reader sets. */

import * as React from "react";
import { useRouter } from "next/navigation";
import { BarList } from "@/components/charts/bar-list";
import { Slider } from "@/components/ui/slider";
import { getModelById, type CatalogModel } from "@/lib/catalog";
import type { AnswerCard } from "@/lib/chat/blocks";
import { modelHref } from "@/lib/catalog/links";
import { apiMonthlyCost } from "@/lib/cost/engine";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { formatUSD } from "@/lib/utils";
import { Frame } from "./frame";

/** The slider runs over powers of ten, from 10 questions a day to 100,000. */
const LOW = 1;
const HIGH = 5;
const STEP = 0.05;

/** Two figures are as exact as a guess about next month can be. */
const round = (n: number) => Number(n.toPrecision(2));

export function CostCard({ card }: { card: Extract<AnswerCard, { kind: "cost" }> }) {
  useCatalogSnapshot();
  const router = useRouter();
  const label = React.useId();
  const [perDay, setPerDay] = React.useState(card.perDay);
  const models = card.ids.map(getModelById).filter((m): m is CatalogModel => !!m);
  if (!models.length) return null;

  const rows = models
    .map((m) => ({
      m,
      month: apiMonthlyCost(m, { requestsPerDay: perDay, avgInputTokens: card.input, avgOutputTokens: card.output, cachedRatio: card.cached, peakFactor: 1 }).total,
    }))
    .sort((a, b) => a.month - b.month);
  const said = perDay.toLocaleString("en-US");

  return (
    <Frame label="What a month costs">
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
          value: month,
          shown: month > 0 && month < 0.01 ? "under 1 cent" : formatUSD(month),
          onClick: () => router.push(modelHref(m.id)),
        }))}
      />
      <p className="mt-2 text-pretty text-muted-foreground">
        A month of answers, with {card.input.toLocaleString("en-US")} tokens in and {card.output.toLocaleString("en-US")} out each time
        {card.cached > 0 && `, and ${Math.round(card.cached * 100)}% of the input from a cache`}.
      </p>
    </Frame>
  );
}
