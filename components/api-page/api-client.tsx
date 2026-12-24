"use client";

import * as React from "react";
import { Watch } from "@/components/api-page/watch";
import { ModelPicker } from "@/components/catalog/model-picker";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Snippet } from "@/components/page/snippet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { blendedPrice, getModelById, PROVIDER_LIST, PROVIDERS, routableModels } from "@/lib/catalog";
import { AUTO_FREE_MODEL_ID } from "@/lib/catalog/agent-tier";
import { modelAvailability } from "@/lib/catalog/availability";
import { modelHref } from "@/lib/catalog/links";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useMounted } from "@/lib/hooks/use-media-query";
import { useProviders } from "@/lib/hooks/use-providers";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { summarizeRouterCalls, useRouterCalls } from "@/lib/hooks/use-router-calls";
import { curlFor, pythonFor, typeScriptFor } from "@/lib/playground/export-code";
import { useKeysStore } from "@/lib/store/keys-store";
import { usePanels } from "@/lib/store/panels-store";
import { cn, formatContext, formatUSD } from "@/lib/utils";

const nameOf = (id: string) => (id === AUTO_FREE_MODEL_ID ? "Best free model" : (getModelById(id)?.name ?? id));
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function ApiClient() {
  const mounted = useMounted();
  const env = useRouteEnv();
  const [model, setModel] = React.useState<string>(AUTO_FREE_MODEL_ID);
  const [message, setMessage] = React.useState("Say hello in five words.");
  // Another free model may only stand in for a free one.
  const m = getModelById(model);
  const free = model === AUTO_FREE_MODEL_ID || (!!env && !!m && modelAvailability(m, env).kind === "free");
  const body = React.useMemo(() => ({ modelId: model, messages: [{ role: "user", content: message }], ...(free ? { freeSwap: true } : {}) }), [model, message, free]);
  const from = mounted ? window.location.origin : "";

  useSurfaceContext({ moduleId: "router", summary: `code that calls Atlas's own address, POST ${from}/api/v1/router/chat, for ${nameOf(model)}`, focus: m ? [m.id] : [] });

  return (
    <Page title="API" heading="API" about="One address for every model. If a free one is slow or down, the next free one answers.">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-9 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section aria-label="The code" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <ModelPicker value={model} onChange={setModel} />
            <Input value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Message" className="min-w-40 flex-1" />
          </div>
          {mounted && <Snippet code={{ typescript: typeScriptFor(body, from), python: pythonFor(body, from), curl: curlFor(body, from) }} />}
        </section>
        <section aria-labelledby="watch">
          <h2 id="watch" className="mb-1 text-lg font-semibold">
            Watch one request
          </h2>
          <p className="mb-4 text-soft">The same request, sent from here. You see who is asked, and who answers.</p>
          <Watch body={body} nameOf={nameOf} />
        </section>
      </div>
      <Fitting chosen={model} onChoose={setModel} />
      <Sent />
      <Keys />
    </Page>
  );
}

/** As many requests as one reads at a glance. */
const FEW = 6;
const CONTEXTS = [0, 32_000, 128_000, 200_000, 1_000_000];
const PRICES = [0.25, 0.5, 1, 2, 5, 10, 20, Infinity];

/** The cheapest models that can do what is needed. */
function Fitting({ chosen, onChoose }: { chosen: string; onChoose: (id: string) => void }) {
  const env = useRouteEnv();
  const snapshot = useCatalogSnapshot();
  const [need, setNeed] = React.useState({ reasoning: false, vision: false, tools: true, own: false });
  const [context, setContext] = React.useState(0);
  const [price, setPrice] = React.useState(PRICES.length - 1);
  const found = React.useMemo(() => {
    void snapshot;
    if (!env) return [];
    return routableModels()
      .flatMap((m) => {
        const { kind } = modelAvailability(m, env);
        if (kind === "unavailable" || (kind === "needs_key" && !need.own)) return [];
        if (m.contextWindow < CONTEXTS[context] || (need.reasoning && !m.capabilities.reasoning) || (need.vision && !m.modalities.includes("vision")) || (need.tools && !m.capabilities.toolUse)) return [];
        const cost = kind === "free" ? 0 : blendedPrice(m);
        return cost <= PRICES[price] ? [{ m, cost, kind }] : [];
      })
      .sort((a, b) => a.cost - b.cost || b.m.contextWindow - a.m.contextWindow);
  }, [env, snapshot, need, context, price]);
  const flip = (k: keyof typeof need) => () => setNeed({ ...need, [k]: !need[k] });

  return (
    <section aria-labelledby="fitting" className="mt-11">
      <h2 id="fitting" className="mb-1 text-lg font-semibold">
        Find a model by what it must do
      </h2>
      <p className="mb-4 text-soft">The cheapest first. Choose one and the code above uses it.</p>
      <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex flex-wrap gap-2">
          <Toggle on={need.tools} onClick={flip("tools")}>
            Uses tools
          </Toggle>
          <Toggle on={need.reasoning} onClick={flip("reasoning")}>
            Thinks first
          </Toggle>
          <Toggle on={need.vision} onClick={flip("vision")}>
            Sees images
          </Toggle>
          <Toggle on={need.own} onClick={flip("own")}>
            Also with my own key
          </Toggle>
        </div>
        <Range label="Reads at least" shown={context ? `${formatContext(CONTEXTS[context])} tokens` : "Any length"} value={context} max={CONTEXTS.length - 1} onChange={setContext} />
        {need.own && <Range label="Costs at most" shown={PRICES[price] === Infinity ? "Any price" : `$${PRICES[price]} per million tokens`} value={price} max={PRICES.length - 1} onChange={setPrice} />}
      </div>
      {found.length ? (
        <ul className="border-t border-border">
          {found.slice(0, 6).map(({ m, cost, kind }) => (
            <li key={m.id} className="flex min-h-12 items-center gap-4 border-b border-border">
              <AppLink href={modelHref(m.id)} className="min-w-0 flex-1 truncate font-medium hover:underline">
                {m.name}
              </AppLink>
              <span className="tnum hidden w-28 text-right text-sm text-muted-foreground sm:block">{formatContext(m.contextWindow)} tokens</span>
              <span className="tnum w-24 text-right text-sm">{kind === "free" ? "Free" : formatUSD(cost, { precise: cost < 1 })}</span>
              <Button size="sm" variant="ghost" disabled={m.id === chosen} onClick={() => onChoose(m.id)}>
                {m.id === chosen ? "In use" : "Use"}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        env && <p className="text-soft">No model does all of that here. {need.own ? "Ask for a little less." : "One on a key of your own might."}</p>
      )}
      {found.length > 6 && <p className="mt-2 text-sm text-muted-foreground">{found.length - 6} more fit as well.</p>}
    </section>
  );
}

function Range({ label, shown, value, max, onChange }: { label: string; shown: string; value: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="w-56">
      <div className="mb-1.5 flex justify-between gap-3 text-sm">
        <span className="text-soft">{label}</span>
        <span className="tnum">{shown}</span>
      </div>
      <Slider aria-label={label} value={[value]} min={0} max={max} step={1} onValueChange={([v]) => onChange(v)} />
    </div>
  );
}

/** What this browser has sent since the page was loaded, from anywhere in Atlas. */
function Sent() {
  const calls = useRouterCalls();
  const s = React.useMemo(() => summarizeRouterCalls(calls), [calls]);
  const [all, setAll] = React.useState(false);
  const facts = [
    s.medianTtftMs !== undefined && `the first word usually came after ${secs(s.medianTtftMs)}`,
    s.fallbackRate > 0 && `${Math.round(s.fallbackRate * 100)}% went to a second provider`,
    s.errors > 0 && `${s.errors} failed`,
    s.spendUsd > 0 ? `${formatUSD(s.spendUsd, { precise: true })} on your key` : "nothing was charged",
  ].filter(Boolean);
  return (
    <section aria-labelledby="sent" className="mt-11">
      <h2 id="sent" className="mb-1 text-lg font-semibold">
        Sent from this browser
      </h2>
      {!calls.length ? (
        <p className="text-soft">Nothing yet. What Chat, Code, Compare and the other pages ask is listed here until you reload.</p>
      ) : (
        <>
          <p className="mb-3 text-soft">
            {s.calls === 1 ? "One request" : `The last ${s.calls} requests`}: {facts.join(", ")}.
          </p>
          <ul className="border-t border-border text-sm">
            {(all ? calls : calls.slice(0, FEW)).map((c) => (
              <li key={c.id} className="flex min-h-10 items-center gap-4 border-b border-border">
                <span className="min-w-0 flex-1 truncate font-medium">{nameOf(c.modelId)}</span>
                <span className="hidden w-40 truncate text-muted-foreground sm:block">{c.provider ? PROVIDERS[c.provider]?.name : ""}</span>
                <span className={cn("w-40 truncate text-right", c.status === "error" ? "text-danger" : "text-muted-foreground")} title={c.error}>
                  {c.status === "streaming" ? "Answering" : c.status === "error" ? "Failed" : c.fellBack ? "Second provider" : "Answered"}
                </span>
                <span className="tnum w-14 shrink-0 text-right text-muted-foreground">{c.ttftMs !== undefined ? secs(c.ttftMs) : c.totalMs !== undefined ? secs(c.totalMs) : ""}</span>
                <span className="tnum hidden w-20 shrink-0 text-right sm:block">{c.costUsd === undefined ? "" : c.costUsd === 0 ? "Free" : formatUSD(c.costUsd, { precise: true })}</span>
              </li>
            ))}
          </ul>
          {!all && calls.length > FEW && (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAll(true)}>
              Show all {calls.length}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function Keys() {
  const { configured, loading } = useProviders();
  const mine = useKeysStore((s) => s.keysPresent);
  const mounted = useMounted();
  const openSettings = usePanels((s) => s.openSettings);
  const has = (id: (typeof mine)[number]) => mounted && mine.includes(id);
  const list = [...PROVIDER_LIST].sort((a, b) => Number(has(b.id)) - Number(has(a.id)) || Number(configured.includes(b.id)) - Number(configured.includes(a.id)));
  return (
    <section aria-labelledby="keys" className="mt-11">
      <h2 id="keys" className="mb-1 text-lg font-semibold">
        Your keys
      </h2>
      <p className="mb-3 max-w-[65ch] text-soft">A key stays in this browser and goes along only with your own requests.</p>
      <ul className="border-t border-border">
        {list.map((p) => (
          <li key={p.id} className="flex min-h-12 items-center gap-4 border-b border-border">
            <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
            <span className="text-sm text-muted-foreground">{loading ? "" : has(p.id) ? "Your key" : configured.includes(p.id) ? "Works without a key" : "No key"}</span>
            <Button size="sm" variant="ghost" onClick={() => openSettings("keys")}>
              {has(p.id) ? "Change" : "Add"}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
