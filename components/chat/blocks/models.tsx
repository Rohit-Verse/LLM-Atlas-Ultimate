"use client";

/** Answers about models: the best ones under a price, one of them, several beside each other. */

import * as React from "react";
import { MakerMark } from "@/components/brand/maker-mark";
import { AppLink as Link } from "@/components/nav/app-link";
import { useRouter } from "next/navigation";
import { useThreadActions } from "@/components/conversation/actions";
import { BarList } from "@/components/charts/bar-list";
import { SortTable } from "@/components/charts/sort-table";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { blendedPrice, getModelById, modelScore, SCORE_SOURCE, type CatalogModel } from "@/lib/catalog";
import { keysThatHelp, modelAvailability, type RouteEnv } from "@/lib/catalog/availability";
import { compareHref, modelHref } from "@/lib/catalog/links";
import { bestModels, rankOf, ratedModels } from "@/lib/catalog/ranking";
import type { AnswerCard } from "@/lib/chat/blocks";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { formatContext, formatUSD } from "@/lib/utils";
import { Frame } from "./frame";

type CardOf<K extends AnswerCard["kind"]> = Extract<AnswerCard, { kind: K }>;

const TOP = 5;
/** Where the slider can stop. */
const PRICES = [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20, 50];

const isFreeHere = (m: CatalogModel, env: RouteEnv | null) => !!env && modelAvailability(m, env).kind === "free";
const runsHere = (m: CatalogModel, env: RouteEnv | null) => !!env && ["free", "your_key"].includes(modelAvailability(m, env).kind);

export function RankingCard({ card }: { card: CardOf<"ranking"> }) {
  useCatalogSnapshot();
  const env = useRouteEnv();
  const router = useRouter();
  const { license, freeHere } = card;
  const label = React.useId();

  const stops = React.useMemo(() => {
    const asked = card.maxPrice === null ? [] : [card.maxPrice];
    return [...new Set([...PRICES, ...asked])].sort((a, b) => a - b);
  }, [card.maxPrice]);
  // One past the last price is no limit.
  const [at, setAt] = React.useState(() => (card.maxPrice === null ? stops.length : stops.indexOf(card.maxPrice)));
  const max = stops[at] ?? null;

  const found = bestModels({ license, freeHere, maxPrice: max }, env, TOP);
  const scale = Math.max(...ratedModels().slice(0, 1).map((m) => modelScore(m)!), 1);
  const kind = [freeHere && "free", license === "open" ? "open" : license === "proprietary" ? "closed" : ""].filter(Boolean).join(" ");
  const limit = max === null ? "" : ` up to ${formatUSD(max)}`;

  return (
    <Frame label="The best models by price">
      <div className="mb-1.5 flex items-center gap-3.5">
        <span id={label} className="shrink-0 font-medium">
          Most I would pay
        </span>
        <Slider
          value={[at]}
          min={0}
          max={stops.length}
          step={1}
          onValueChange={([v]) => setAt(v)}
          aria-labelledby={label}
          aria-valuetext={max === null ? "Any price" : `${formatUSD(max)} per million tokens`}
        />
        <span className="tnum w-[4.5rem] shrink-0 text-right font-medium">{max === null ? "Any price" : formatUSD(max)}</span>
      </div>
      <BarList
        label={`Best ${kind} models${limit}`.replace(/\s+/g, " ")}
        max={scale}
        rows={found.map((m) => ({
          id: m.id,
          label: m.name,
          mark: <MakerMark maker={m.provider} size={18} />,
          value: modelScore(m)!,
          note: formatUSD(blendedPrice(m)),
          onClick: () => router.push(modelHref(m.id)),
        }))}
      />
      <p aria-live="polite" className="mt-2 text-pretty text-muted-foreground">
        {found.length ? `${found[0].name} is the strongest ${kind ? `${kind} ` : ""}model${limit}. ` : `No rated ${kind ? `${kind} ` : ""}model costs that little. `}
        Scores by{" "}
        <a href={SCORE_SOURCE.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          {SCORE_SOURCE.name}
        </a>
        ; price per million tokens, three parts input to one part output.
      </p>
    </Frame>
  );
}

const day = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : iso;
};

export function ModelCard({ card }: { card: CardOf<"model"> }) {
  useCatalogSnapshot();
  const env = useRouteEnv();
  const { answerWith } = useThreadActions();
  const m = getModelById(card.id);
  if (!m) return null;
  const score = modelScore(m);
  const place = rankOf(m);
  const facts: [string, string][] = [
    ["Score", score === undefined ? "Not rated yet" : place ? `${score}, number ${place.rank} of ${place.of}` : String(score)],
    ["Input", `${formatUSD(m.pricing.inputPerM)} per million`],
    ["Output", `${formatUSD(m.pricing.outputPerM)} per million`],
    ["Reads at once", `${formatContext(m.contextWindow)} tokens`],
  ];
  return (
    <Frame label={m.name}>
      <div className="flex items-start gap-3.5">
        <MakerMark maker={m.provider} size={28} className="mt-1.5" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">{m.name}</h3>
          <p className="text-muted-foreground">
            {m.provider}, released {day(m.releaseDate)}
          </p>
        </div>
        {isFreeHere(m, env) && <span className="shrink-0 rounded-md bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">Free here</span>}
      </div>
      <dl className="my-3.5 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="tnum font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" asChild>
          <Link href={modelHref(m.id)}>Open its page</Link>
        </Button>
        {answerWith && runsHere(m, env) && (
          <Button size="sm" onClick={() => answerWith(m.id)}>
            Chat with it
          </Button>
        )}
        <Button size="sm" asChild>
          <Link href={compareHref([m.id])}>Compare</Link>
        </Button>
      </div>
    </Frame>
  );
}

export function CompareCard({ card }: { card: CardOf<"compare"> }) {
  useCatalogSnapshot();
  const env = useRouteEnv();
  const models = card.ids.map(getModelById).filter((m): m is CatalogModel => !!m);
  if (!models.length) return null;
  return (
    <Frame label="These models beside each other" className="px-1.5 py-1">
      <SortTable
        columns={[
          { label: "Model" },
          { label: "Score", numeric: true },
          { label: "Input", numeric: true },
          { label: "Output", numeric: true },
          { label: "Reads at once", numeric: true },
          { label: "Here" },
        ]}
        rows={models.map((m) => {
          const at = env ? modelAvailability(m, env) : null;
          const kind = at?.kind;
          const here = kind === "free" ? "Free" : kind === "your_key" ? "Your key" : at && keysThatHelp(m, at).length ? "Needs a key" : kind ? "Not available" : null;
          return {
            id: m.id,
            cells: [
              {
                value: m.name,
                show: (
                  <Link href={modelHref(m.id)} className="underline-offset-4 hover:underline">
                    {m.name}
                  </Link>
                ),
              },
              { value: modelScore(m) ?? null, show: modelScore(m) ?? <span className="text-muted-foreground">Not rated</span> },
              { value: m.pricing.inputPerM, show: formatUSD(m.pricing.inputPerM) },
              { value: m.pricing.outputPerM, show: formatUSD(m.pricing.outputPerM) },
              { value: m.contextWindow, show: formatContext(m.contextWindow) },
              { value: here, show: here && <span className={kind === "free" ? "text-accent" : "text-muted-foreground"}>{here}</span> },
            ],
          };
        })}
      />
    </Frame>
  );
}
