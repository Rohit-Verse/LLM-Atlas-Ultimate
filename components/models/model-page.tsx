"use client";

/** One model: where it stands, what comes close for less, what a month costs, and what it can do. */

import * as React from "react";
import { MakerMark } from "@/components/brand/maker-mark";
import { ArrowLeft } from "lucide-react";
import { MonthCost } from "@/components/catalog/month-cost";
import { BarList } from "@/components/charts/bar-list";
import { Cover } from "@/components/charts/cover";
import { AppLink } from "@/components/nav/app-link";
import { Heading, useGone } from "@/components/page/page";
import { Header } from "@/components/workbench/header";
import { Button } from "@/components/ui/button";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { BENCHMARK_MAP, blendedPrice, getModelById, modelScore, producesImages, PROVIDERS, type CatalogModel } from "@/lib/catalog";
import { keysThatHelp, modelAvailability } from "@/lib/catalog/availability";
import { compareHref, modelHref } from "@/lib/catalog/links";
import { rankOf, ratedModels } from "@/lib/catalog/ranking";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { useScrollMemory } from "@/lib/hooks/use-page-scroll";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { bestForPrice, closeForLess, dated, freeHere, onMap } from "@/lib/models/view";
import { setStage, useLandscape, useStage } from "@/lib/relief/stage";
import { useKeysStore } from "@/lib/store/keys-store";
import { cn, formatContext, formatUSD } from "@/lib/utils";
import { ModelMap } from "./model-map";

/** What a test is about, in words. Its own name follows. */
const ABOUT: Record<string, string> = {
  mmlu: "General knowledge",
  gpqa: "Graduate science",
  humaneval: "Writing code",
  swebench: "Fixing real code",
  math: "Mathematics",
  aime: "Contest mathematics",
  mmmu: "Reading images",
  arena: "People’s votes",
  "aa-coding": "Writing code",
  "aa-agentic": "Working with tools",
  "design-arena": "Votes for its designs",
};

export function ModelPage({ model: given }: { model: CatalogModel }) {
  const snapshot = useCatalogSnapshot();
  const m = getModelById(given.id) ?? given;
  const env = useRouteEnv();
  const { go } = useGo();
  const phone = useMediaQuery("(max-width: 759px)");
  const [hot, setHot] = React.useState<string | null>(null);
  const connect = useKeysStore((s) => s.setKeyModalOpen);

  const place = rankOf(m);
  const plotted = onMap([m]).length > 0;
  const near = React.useMemo(() => closeForLess(m, snapshot.models), [m, snapshot]);
  const beside = React.useMemo(() => {
    const others = near.length ? near.slice(0, 3) : bestForPrice(snapshot.models).filter((x) => x.id !== m.id).slice(-3);
    return [m, ...others].filter((x) => blendedPrice(x) > 0);
  }, [m, near, snapshot]);
  const tests = m.benchmarks.filter((b) => b.key !== "aa-intelligence");
  const score = modelScore(m);
  const best = modelScore(ratedModels()[0] ?? m) ?? 100;

  useSurfaceContext({ moduleId: "leaderboard", summary: `the page of ${m.name}`, focus: [m.id] });

  // The camera stands at its peak while the top of the page is in sight.
  const scroll = useScrollMemory(modelHref(m.id));
  const [below, mark] = useGone();
  const [past, end] = useGone();
  const { works } = useStage();
  const land = plotted && works !== false;
  useLandscape(land && !past ? "peak" : null, m.id);
  React.useEffect(() => {
    if (land && !past) setStage({ hot: m.id });
  }, [land, past, m.id]);

  return (
    <>
      <Header title={below ? m.name : null} />
      <div ref={scroll} data-page-scroll className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="relative isolate">
          {land && <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-background from-20% via-background/75 via-45% to-transparent to-70% max-[899px]:hidden" />}
          <div className={cn("mx-auto grid w-full max-w-[70.25rem] px-4 sm:px-8 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]", land && "min-[900px]:min-h-[min(30rem,62svh)]")}>
            <div data-keep className={cn("flex flex-col justify-center pb-6 pt-1", !land && "min-[900px]:col-span-2")}>
              <span ref={mark} aria-hidden className="block h-px" />
              <MakerMark maker={m.provider} size={44} className="mb-4" />
              <Heading about={m.blurb || `A model by ${m.provider}.`}>{m.name}</Heading>
              <div className="flex flex-wrap items-center gap-2">
                <Actions model={m} env={env} connect={connect} go={go} />
              </div>
            </div>
            {land && <div data-room className="h-[17rem] min-[900px]:h-auto" />}
          </div>
          <span ref={end} aria-hidden className="absolute bottom-0 h-px w-px" />
        </div>
        <div className={cn("relative", land && "bg-background before:pointer-events-none before:absolute before:inset-x-0 before:-top-20 before:h-20 before:bg-gradient-to-t before:from-background")}>
          <div className="mx-auto w-full max-w-[70.25rem] px-4 pb-16 pt-5 sm:px-8">
      <div className="grid gap-x-8 gap-y-8 min-[900px]:grid-cols-[minmax(0,1fr)_15.5rem]">
        <div className="min-w-0 space-y-7">
          {plotted ? (
            <ModelMap models={snapshot.models} selected={m.id} hot={hot} onHot={setHot} onPick={(id) => id !== m.id && go(modelHref(id))} isFree={(x) => freeHere(x, env)} height={phone ? 280 : 330} names={9} />
          ) : (
            <Cover name={m.name} width={700} height={180} className="rounded-2xl" />
          )}
          <Section title={near.length ? "Close to it, for less" : place ? "Nothing cheaper comes close" : "Not rated yet"}>
            {near.length ? (
              <BarList
                label={`Models close to ${m.name}, for less`}
                max={best}
                rows={near.map((x) => ({ id: x.id, label: x.name, mark: <MakerMark maker={x.provider} size={18} />, value: modelScore(x)!, note: formatUSD(blendedPrice(x)), onClick: () => go(modelHref(x.id)) }))}
              />
            ) : (
              <p className="max-w-[60ch] text-soft">
                {place ? "Every cheaper model scores at least five points lower." : "The independent index has not rated this model, so there is nothing to place it against."}
              </p>
            )}
          </Section>
          {blendedPrice(m) > 0 && (
            <Section title="What a month costs">
              <div className="text-sm">
                <MonthCost models={beside} chosen={m.id} />
              </div>
            </Section>
          )}
          {tests.length > 0 && (
            <Section title="Other tests">
              <ul className="divide-y divide-border">
                {tests.map((t) => {
                  const def = BENCHMARK_MAP[t.key];
                  const percent = def?.unit !== "elo";
                  return (
                    <li key={t.key} className="flex items-center gap-4 py-2.5 text-sm">
                      <span className="min-w-0 flex-1">
                        {ABOUT[t.key] ?? def?.label ?? t.key}
                        <span className="block text-xs text-muted-foreground">
                          {def?.label ?? t.key}, {t.sourceUrl ? <a href={t.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">{t.source}</a> : t.source}, {dated(t.measuredAt, "month")}
                        </span>
                      </span>
                      {percent && (
                        <span aria-hidden className="hidden h-[7px] w-32 overflow-hidden rounded bg-surface-3 sm:block">
                          <span className="block h-full rounded bg-muted-foreground" style={{ width: `${Math.min(100, t.score)}%` }} />
                        </span>
                      )}
                      <span className="tnum w-14 text-right font-medium">{percent ? `${t.score}%` : Math.round(t.score)}</span>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}
        </div>
        <Facts model={m} score={score} place={place} />
      </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2.5 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Actions({ model: m, env, connect, go }: { model: CatalogModel; env: ReturnType<typeof useRouteEnv>; connect: ReturnType<typeof useKeysStore.getState>["setKeyModalOpen"]; go: (href: string) => void }) {
  const at = env ? modelAvailability(m, env) : null;
  const keys = at ? keysThatHelp(m, at) : [];
  const served = m.status !== "upcoming" && m.status !== "deprecated" && (at?.kind !== "unavailable" || keys.length > 0);
  const inCode = async () => {
    const { useCodeStore } = await import("@/lib/store/code-store");
    useCodeStore.getState().setModelId(m.id);
    go("/code");
  };
  return (
    <>
      <Button asChild size="sm" variant="ghost" className="-ml-3 text-muted-foreground">
        <AppLink href="/models">
          <ArrowLeft className="size-4" aria-hidden />
          Models
        </AppLink>
      </Button>
      {served && (
        <>
          {keys.length > 0 ? (
            <Button variant="primary" onClick={() => connect(true, keys[0])}>
              Connect a key to use it
            </Button>
          ) : (
            <Button variant="primary" asChild>
              <AppLink href={`/chat?model=${encodeURIComponent(m.id)}`} prefetch={false}>
                Chat with it
              </AppLink>
            </Button>
          )}
          {!keys.length && m.capabilities.toolUse && <Button onClick={() => void inCode()}>Use in Code</Button>}
          <Button asChild>
            <AppLink href={compareHref([m.id])} prefetch={false}>
              Compare
            </AppLink>
          </Button>
        </>
      )}
      <span className={at?.kind === "free" ? "text-sm text-accent" : "text-sm text-muted-foreground"}>
        {m.status === "upcoming"
          ? "Announced, not out yet"
          : m.status === "deprecated"
            ? "No longer served by any provider"
            : at?.kind === "free"
              ? "Free here, no key needed"
              : at?.kind === "your_key"
                ? "Runs on your own key"
                : keys.length > 0
                  ? "Needs your own key"
                  : at
                    ? "Cannot run here"
                    : ""}
      </span>
    </>
  );
}

function Facts({ model: m, score, place }: { model: CatalogModel; score: number | undefined; place: ReturnType<typeof rankOf> }) {
  const priced = m.status !== "upcoming";
  const usd = (n: number) => (n === 0 ? "Free" : formatUSD(n, { precise: n < 0.1 }));
  const can = ["answer in text", m.modalities.includes("vision") && "see images", producesImages(m) && "make images", m.capabilities.toolUse && "use tools", m.capabilities.reasoning && "think first"].filter(Boolean).join(", ");
  const facts: [string, React.ReactNode][] = [
    ["Input, per million tokens", priced ? usd(m.pricing.inputPerM) : "Not stated"],
    ["Output, per million tokens", priced ? usd(m.pricing.outputPerM) : "Not stated"],
    ...(m.pricing.cachedInputPerM ? [["Repeated input, per million tokens", usd(m.pricing.cachedInputPerM)] as [string, string]] : []),
    ["Reads at once", `${formatContext(m.contextWindow)} tokens`],
    ["Writes at most", m.maxOutput ? `${formatContext(m.maxOutput)} tokens` : "Not stated"],
    ["Can", can],
    ["Weights", m.license === "open" ? "Open, you can run it yourself" : "Closed"],
    ...(m.latencyMs ? [["First word after", `about ${(m.latencyMs / 1000).toFixed(1)} s`] as [string, string]] : []),
    ...(m.throughputTps ? [["Writes", `about ${m.throughputTps} tokens a second`] as [string, string]] : []),
    ["Made by", m.provider],
    ["Released", dated(m.releaseDate)],
    ["Runs through", [...new Set(m.routes.map((r) => PROVIDERS[r.provider]?.name ?? r.provider))].join(", ") || "Not stated"],
  ];
  return (
    <aside aria-label="Facts">
      <p className="tnum font-display text-[2.875rem] leading-none">{score ?? "–"}</p>
      <p className="mb-3.5 mt-1 text-xs text-muted-foreground">{place ? `Score, number ${place.rank} of ${place.of}` : "Not rated yet"}</p>
      <dl className="grid grid-cols-2 gap-x-6 min-[900px]:grid-cols-1">
        {facts.map(([k, v]) => (
          <div key={k} className="border-t border-border py-2.5">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="tnum text-body font-medium leading-snug">{v}</dd>
          </div>
        ))}
      </dl>
      {m.metaConfidence === "derived" && (
        <p className="border-t border-border pt-2.5 text-pretty text-xs text-muted-foreground">
          Its provider publishes only a name, so how much it reads and what it can do are worked out from that name and may be wrong.
        </p>
      )}
    </aside>
  );
}
