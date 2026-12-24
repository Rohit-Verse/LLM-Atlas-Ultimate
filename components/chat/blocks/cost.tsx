"use client";

/** What a month of answers costs, at a volume the reader sets. */

import * as React from "react";
import { MonthCost } from "@/components/catalog/month-cost";
import { getModelById, type CatalogModel } from "@/lib/catalog";
import type { AnswerCard } from "@/lib/chat/blocks";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { Frame } from "./frame";

export function CostCard({ card }: { card: Extract<AnswerCard, { kind: "cost" }> }) {
  useCatalogSnapshot();
  const models = card.ids.map(getModelById).filter((m): m is CatalogModel => !!m);
  if (!models.length) return null;
  return (
    <Frame label="What a month costs">
      <MonthCost models={models} perDay={card.perDay} input={card.input} output={card.output} cached={card.cached} />
    </Frame>
  );
}
