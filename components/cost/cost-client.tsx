"use client";

import * as React from "react";
import { MakerMark } from "@/components/brand/maker-mark";
import { ChevronRight } from "lucide-react";
import { ModelMultiPicker } from "@/components/catalog/model-picker";
import { BarList } from "@/components/charts/bar-list";
import { Roll } from "@/components/motion/roll";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { useGo } from "@/components/workbench/use-go";
import { useSurfaceCommands } from "@/lib/agent/surface-commands";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { costSurface } from "@/lib/agent/surface-summaries";
import { getModelById, modelScore, type CatalogModel } from "@/lib/catalog";
import { compareHref, modelHref } from "@/lib/catalog/links";
import { resolveModelId } from "@/lib/catalog/resolve";
import { breakEvenRequestsPerDay, DEFAULT_SELFHOST, selfHostEstimate, type SelfHostAssumptions, type Workload } from "@/lib/cost/engine";
import { asCsv, cheaperThan, monthly, rounded, startWith } from "@/lib/cost/view";
import { useAddress } from "@/lib/hooks/use-address";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { freeHere } from "@/lib/models/view";
import { formatUSD } from "@/lib/utils";

const USES: { name: string; perDay: number; input: number; output: number }[] = [
  { name: "Support bot", perDay: 1000, input: 900, output: 350 },
  { name: "Coding helper", perDay: 320, input: 12000, output: 1500 },
  { name: "Search my documents", perDay: 5000, input: 3000, output: 250 },
];

const dollars = (n: number) => (n > 0 && n < 0.01 ? "under 1 cent" : formatUSD(n >= 100 ? Math.round(n) : n).replace(/(?<=^\$\d{3})\.00$/, ""));
const count = (n: number) => n.toLocaleString("en-US");

/** `/cost?model=…` begins with that one. */
export function CostClientFromAddress() {
  const model = useAddress().get("model") ?? undefined;
  return <CostClient key={model} initialModelId={model} />;
}

/** What a month would cost with each model, for the use one describes. */
export function CostClient({ initialModelId }: { initialModelId?: string }) {
  const { models } = useCatalogSnapshot();
  const env = useRouteEnv();
  const { startNew } = useGo();
  const [w, setW] = React.useState<Workload>({ requestsPerDay: USES[0].perDay, avgInputTokens: USES[0].input, avgOutputTokens: USES[0].output, cachedRatio: 0, peakFactor: 1 });
  const [ids, setIds] = React.useState<string[]>(() => {
    const first = startWith(models).map((m) => m.id);
    const asked = resolveModelId(initialModelId);
    return asked && !first.includes(asked) ? [asked, ...first] : first;
  });
  const [picked, setPicked] = React.useState<string | null>(() => resolveModelId(initialModelId) ?? null);

  // A model the catalog no longer has simply leaves the list.
  const list = React.useMemo(
    () =>
      ids
        .map((id) => getModelById(id))
        .filter((m): m is CatalogModel => !!m && m.status !== "upcoming")
        .sort((a, b) => monthly(a, w) - monthly(b, w)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new catalog brings new prices
    [ids, w, models],
  );
  // To begin with, one in the upper middle: good enough that a cheaper choice is worth knowing.
  const usual = React.useMemo(() => [...list].sort((a, b) => (modelScore(b) ?? 0) - (modelScore(a) ?? 0))[Math.min(2, list.length - 1)], [list]);
  const chosen = list.find((m) => m.id === picked) ?? usual;
  const less = React.useMemo(() => chosen && cheaperThan(chosen, models, w), [chosen, models, w]);

  useSurfaceContext(costSurface({ selectedIds: ids, inputPerMonth: w.requestsPerDay * w.avgInputTokens * 30, outputPerMonth: w.requestsPerDay * w.avgOutputTokens * 30 }));
  useSurfaceCommands(
    React.useMemo(
      () => ({
        moduleId: "cost",
        accepts: ["select" as const],
        run: (command) => {
          if (command.kind !== "select") return false;
          const { op, modelIds } = command;
          setIds((now) => (op === "clear" ? [] : op === "set" ? [...modelIds] : op === "add" ? [...new Set([...now, ...modelIds])] : now.filter((id) => !modelIds.includes(id))));
          return true;
        },
      }),
      [],
    ),
  );

  const toggle = (id: string) => {
    setIds((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
    if (!ids.includes(id)) setPicked(id);
  };
  const choose = (id: string) => {
    if (!ids.includes(id)) setIds([...ids, id]);
    setPicked(id);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([asCsv(list, w)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "atlas-cost.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const use = `${count(w.requestsPerDay)} questions a day, ${count(w.avgInputTokens)} tokens in and ${count(w.avgOutputTokens)} out each time${w.cachedRatio ? `, ${Math.round(w.cachedRatio * 100)}% of the input from a cache` : ""}`;

  return (
    <Page
      title="Cost"
      heading="Cost"
      about="What a month would cost, at today’s prices."
      bar={
        <Button size="sm" variant="ghost" onClick={download} disabled={!list.length}>
          Download
        </Button>
      }
    >
      <div className="mb-6 flex flex-wrap gap-2">
        {USES.map((u) => {
          const on = u.perDay === w.requestsPerDay && u.input === w.avgInputTokens && u.output === w.avgOutputTokens;
          return (
            <Toggle key={u.name} on={on} onClick={() => setW({ ...w, requestsPerDay: u.perDay, avgInputTokens: u.input, avgOutputTokens: u.output })}>
              {u.name}
            </Toggle>
          );
        })}
      </div>

      <div className="grid gap-9 lg:grid-cols-[15.5rem_minmax(0,1fr)]">
        <div className="grid content-start gap-6 sm:max-lg:grid-cols-2">
          <Amount label="Questions a day" value={w.requestsPerDay} low={1} high={6} onChange={(requestsPerDay) => setW({ ...w, requestsPerDay })} />
          <Amount label="Tokens in, each time" value={w.avgInputTokens} low={1} high={5.3} onChange={(avgInputTokens) => setW({ ...w, avgInputTokens })} />
          <Amount label="Tokens out, each time" value={w.avgOutputTokens} low={1} high={4.3} onChange={(avgOutputTokens) => setW({ ...w, avgOutputTokens })} />
          <Part label="Input that repeats" value={w.cachedRatio} onChange={(cachedRatio) => setW({ ...w, cachedRatio })} />
          <p className="text-pretty text-sm text-muted-foreground sm:col-span-full">
            A token is about three quarters of a word. This page is roughly 300. Input that repeats, such as long instructions, costs less where a maker keeps it in a cache.
          </p>
        </div>

        <div className="min-w-0">
          {!chosen ? (
            <Empty title="No model chosen" actions={<ModelMultiPicker selected={ids} onToggle={toggle} />}>
              Add one to see what a month costs.
            </Empty>
          ) : (
            <>
              <p className="font-display text-[3.25rem] leading-none">
                <Roll value={monthly(chosen, w)} format={dollars} />
              </p>
              <p className="mt-2.5 min-h-12 max-w-[60ch] text-pretty text-body text-soft">
                a month with {chosen.name}
                {modelScore(chosen) !== undefined ? `, which scores ${modelScore(chosen)}. ` : ". "}
                {less ? (
                  <>
                    <button type="button" onClick={() => choose(less.id)} className="font-medium text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground">
                      {less.name}
                    </button>{" "}
                    scores {modelScore(less)} and saves <strong className="text-foreground">{dollars(monthly(chosen, w) - monthly(less, w))}</strong> of it.
                  </>
                ) : (
                  modelScore(chosen) !== undefined && "Nothing close to it costs clearly less."
                )}
              </p>

              <div className="mb-6 mt-4 flex flex-wrap gap-2">
                {less && (
                  <Button size="sm" asChild>
                    <AppLink href={compareHref([chosen.id, less.id])}>Compare the two</AppLink>
                  </Button>
                )}
                <Button size="sm" asChild>
                  <AppLink href={modelHref(chosen.id)}>About {chosen.name}</AppLink>
                </Button>
                <Button size="sm" onClick={() => startNew("chat", `I expect ${use}. With ${chosen.name} that is ${dollars(monthly(chosen, w))} a month. How could I spend less without worse answers?`)}>
                  Ask in Chat
                </Button>
                {list.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => toggle(chosen.id)}>
                    Remove
                  </Button>
                )}
              </div>

              <BarList
                label="Cost of a month with each model"
                ranked={false}
                rows={list.map((m) => ({
                  id: m.id,
                  label: m.name,
                  mark: <MakerMark maker={m.provider} size={18} />,
                  value: monthly(m, w),
                  shown: dollars(monthly(m, w)),
                  note: env && freeHere(m, env) ? "Free here" : (modelScore(m) ?? "Not rated"),
                  tone: m.id === chosen.id ? "action" : "quiet",
                  onClick: () => setPicked(m.id),
                }))}
              />
              <div className="mt-3">
                <ModelMultiPicker selected={ids} onToggle={toggle} />
              </div>
              <OwnComputers w={w} list={list} />
            </>
          )}
        </div>
      </div>
    </Page>
  );
}

/** A number one can drag over powers of ten, or type exactly. */
function Amount({ label, value, low, high, onChange }: { label: string; value: number; low: number; high: number; onChange: (n: number) => void }) {
  const id = React.useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm text-soft">
        {label}
      </label>
      <input
        id={id}
        inputMode="numeric"
        value={count(value)}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, "").slice(0, 9));
          onChange(n);
        }}
        className="tnum -ml-1.5 mb-2 block w-full rounded-md bg-transparent px-1.5 text-xl font-medium hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      />
      <Slider
        value={[Math.min(high, Math.max(low, Math.log10(Math.max(1, value))))]}
        min={low}
        max={high}
        step={0.02}
        onValueChange={([v]) => onChange(rounded(10 ** v))}
        aria-label={label}
        aria-valuetext={count(value)}
      />
    </div>
  );
}

function Part({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const said = `${Math.round(value * 100)}%`;
  return (
    <div>
      <span className="text-sm text-soft">{label}</span>
      <div className="tnum mb-2 text-xl font-medium">{said}</div>
      <Slider value={[value]} min={0} max={0.95} step={0.05} onValueChange={([v]) => onChange(v)} aria-label={label} aria-valuetext={said} />
    </div>
  );
}

/** Whether an open model on rented computers would cost less. */
function OwnComputers({ w, list }: { w: Workload; list: readonly CatalogModel[] }) {
  const [a, setA] = React.useState<SelfHostAssumptions>(DEFAULT_SELFHOST);
  const est = selfHostEstimate(a, w);
  const open = list.find((m) => m.license === "open" && monthly(m, w) > 0);
  const even = open && breakEvenRequestsPerDay(open, w, est.monthly);
  const field = (label: string, key: keyof SelfHostAssumptions, scale = 1, step = 1) => (
    <label className="text-sm text-soft">
      {label}
      <Input type="number" min={0} step={step} value={Math.round(a[key] * scale * 100) / 100} onChange={(e) => setA({ ...a, [key]: Math.max(0, Number(e.target.value) || 0) / scale })} className="tnum mt-1.5" />
    </label>
  );
  return (
    <details className="group mt-8 border-t border-border pt-3">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
        An open model on your own computers
      </summary>
      <div className="pt-2">
        <p className="max-w-[65ch] text-pretty text-body text-soft">
          <strong className="text-foreground">{formatUSD(est.monthly)}</strong> a month, however many questions you ask.{" "}
          {est.saturated
            ? "That is not enough for the use above: it asks for more tokens than these computers can write."
            : open && even && Number.isFinite(even)
              ? `Paying ${open.name} for each answer costs the same at ${count(rounded(even))} questions a day.`
              : ""}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5">
          {field("Graphics cards", "gpuCount")}
          {field("Dollars an hour each", "gpuHourly", 1, 0.25)}
          {field("Tokens a second", "throughputTps", 1, 10)}
          {field("Time in use, %", "utilization", 100, 5)}
          {field("Running costs on top, %", "overhead", 100, 5)}
        </div>
      </div>
    </details>
  );
}
