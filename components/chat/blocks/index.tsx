"use client";

import * as React from "react";
import { useThreadActions } from "@/components/conversation/actions";
import { getModelById } from "@/lib/catalog";
import { bestModels } from "@/lib/catalog/ranking";
import type { AnswerCard } from "@/lib/chat/blocks";
import { routeEnvNow } from "@/lib/hooks/use-route-env";
import { CostCard } from "./cost";
import { NextSteps } from "./frame";
import { CompareCard, ModelCard, RankingCard } from "./models";
import { NewsCards } from "./news";

export const AnswerCards = React.memo(function AnswerCards({ cards }: { cards: AnswerCard[] }) {
  return (
    <>
      {cards.map((c) => {
        switch (c.kind) {
          case "ranking":
            return <RankingCard key={c.kind} card={c} />;
          case "model":
            return <ModelCard key={c.kind} card={c} />;
          case "compare":
            return <CompareCard key={c.kind} card={c} />;
          case "cost":
            return <CostCard key={c.kind} card={c} />;
          case "news":
            return <NewsCards key={c.kind} stories={c.stories} />;
        }
      })}
    </>
  );
});

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? ""));

/** Where an answer about models usually goes next. Fixed, so they cost no request and are there at once. */
export function CardNextSteps({ cards }: { cards: AnswerCard[] }) {
  const { say } = useThreadActions();
  if (!say) return null;
  const ids = cards.flatMap((c) =>
    c.kind === "ranking" ? bestModels(c, routeEnvNow(), 3).map((m) => m.id) : c.kind === "compare" || c.kind === "cost" ? c.ids.slice(0, 4) : c.kind === "model" ? [c.id] : [],
  );
  const names = [...new Set(ids)].map((id) => getModelById(id)?.name).filter((n): n is string => !!n);
  if (!names.length) return null;
  const has = (kind: AnswerCard["kind"]) => cards.some((c) => c.kind === kind);
  const ask = (label: string, text: string) => ({ label, onClick: () => say(text) });
  return (
    <NextSteps
      items={[
        ...(has("ranking") && names.length > 1 ? [ask(`Compare the best ${names.length === 2 ? "two" : "three"}`, `Compare ${list(names)}.`)] : []),
        ...(!has("cost") ? [ask(names.length > 1 ? "What would they cost a month?" : "What would it cost a month?", `What would ${list(names)} cost me a month?`)] : []),
        ...(has("model") && !has("news") ? [ask("What is new about it?", `What is in the news about ${names[0]}?`)] : []),
      ]}
    />
  );
}
