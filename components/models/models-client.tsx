"use client";

import * as React from "react";
import { ArrowUp, ChevronDown, GitCompareArrows, Search, X } from "lucide-react";
import { Legend } from "@/components/charts/legend";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Segmented, Toggle } from "@/components/ui/segmented";
import { Slider } from "@/components/ui/slider";
import { useGo } from "@/components/workbench/use-go";
import { sortKeyForSpoken, useSurfaceCommands } from "@/lib/agent/surface-commands";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { leaderboardSurface } from "@/lib/agent/surface-summaries";
import { blendedPrice, getModelById, isNewModel, modelScore, SCORE_SOURCE, type CatalogModel } from "@/lib/catalog";
import { compareHref, modelHref } from "@/lib/catalog/links";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useGlide } from "@/lib/hooks/use-glide";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { ANY, dated, FIRST_WAY, fits, freeHere, ordered, PRICES, type Filters, type SortKey } from "@/lib/models/view";
import { cn, formatContext, formatUSD } from "@/lib/utils";
import { MoreFilters } from "./filters";
import { ModelMap } from "./model-map";
import { Timeline } from "./timeline";

type View = "map" | "list" | "time";
interface Kept {
  view: View;
  filters: Filters;
  sort: SortKey;
  way: "up" | "down";
  compare: string[];
}

const VIEWS = [
  { value: "map", label: "Map" },
  { value: "list", label: "List" },
  { value: "time", label: "Over time" },
] as const;

/** Rows under the map. The list on its own begins with more. */
const FEW = 12;
const SOME = 40;

/** How the page was left, for coming back from a model's own page. */
let kept: Kept | null = null;

const GRID = "grid grid-cols-[1.25rem_minmax(0,1fr)_2.25rem_3.75rem_2rem] items-center gap-3 md:grid-cols-[1.25rem_minmax(0,1fr)_18%_2.25rem_4rem_4rem_5.5rem_2rem]";

export function ModelsClient({ access }: { access?: "free" | "byok" }) {
  const snapshot = useCatalogSnapshot();
  const env = useRouteEnv();
  const { go } = useGo();
  const phone = useMediaQuery("(max-width: 759px)");
  const [state, setState] = React.useState<Kept>(() => {
    const fresh: Kept = { view: "map", filters: ANY, sort: "intelligence", way: "down", compare: [] };
    return access ? { ...fresh, filters: { ...ANY, access } } : (kept ?? fresh);
  });
  const { filters, sort, way, compare } = state;
  /** Atlas brings a list of its own, without scores, for the time before its first look at the catalogs. */
  const rated = snapshot.stats.rated > 0;
  const view = rated ? state.view : "list";
  const patch = React.useCallback((p: Partial<Kept>) => setState((s) => ({ ...s, ...p })), []);
  const set = React.useCallback((p: Partial<Filters>) => setState((s) => ({ ...s, filters: { ...s.filters, ...p } })), []);
  React.useEffect(() => {
    kept = state;
  }, [state]);

  const [picked, setPicked] = React.useState<string | null>(null);
  const [hot, setHot] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);

  const search = React.useDeferredValue(filters.search);
  const found = React.useMemo(() => {
    const f = { ...filters, search };
    return ordered(snapshot.models.filter((m) => fits(m, f, env)), sort, way);
  }, [snapshot, filters, search, env, sort, way]);
  const shown = React.useMemo(() => new Set(found.map((m) => m.id)), [found]);
  const top = React.useMemo(() => ordered(snapshot.models.filter((m) => modelScore(m) !== undefined && m.status !== "deprecated"), "intelligence")[0], [snapshot]);
  const isFree = React.useCallback((m: CatalogModel) => freeHere(m, env), [env]);
  const first = view === "list" ? SOME : FEW;
  const rows = all ? found : found.slice(0, first);
  const chosen = picked && shown.has(picked) && view === "map" ? getModelById(picked) : undefined;

  useSurfaceContext(
    leaderboardSurface({
      matched: found.length,
      total: snapshot.models.length,
      sort,
      access: filters.access,
      license: filters.license,
      search: filters.search,
      expandedId: chosen?.id ?? null,
      compareIds: compare,
    }),
  );
  useSurfaceCommands(
    React.useMemo(
      () => ({
        moduleId: "leaderboard",
        accepts: ["filter" as const],
        // Says what it did: "sorted by speed" after nothing changed would be a lie.
        run: (command) => {
          if (command.kind !== "filter") return false;
          if (command.clear) {
            patch({ filters: ANY, sort: "intelligence", way: "down" });
            return true;
          }
          const key = sortKeyForSpoken(command.sort) as SortKey | null;
          if (command.access) set({ access: command.access });
          if (command.openWeights) set({ license: "open" });
          if (key) patch({ sort: key, way: FIRST_WAY[key] });
          return !!(command.access || command.openWeights || key);
        },
      }),
      [patch, set],
    ),
  );

  const sortBy = (key: SortKey) => patch({ sort: key, way: key === sort ? (way === "up" ? "down" : "up") : FIRST_WAY[key] });
  const toggleCompare = React.useCallback(
    (id: string) => setState((s) => ({ ...s, compare: s.compare.includes(id) ? s.compare.filter((x) => x !== id) : [...s.compare, id] })),
    [],
  );
  const open = (id: string) => go(modelHref(id));
  const { stats } = snapshot;
  const at = filters.maxPrice === null ? PRICES.length : PRICES.indexOf(filters.maxPrice);
  const priceSaid = filters.maxPrice === null ? "Any price" : `Up to ${formatUSD(filters.maxPrice)}`;

  return (
    <Page
      title="Models"
      heading="Models"
      about={`${stats.models} models from ${stats.makers} makers${rated ? `, ${stats.rated} of them independently rated` : ""}.${top ? ` ${top.name} leads.` : ""}`}
      tools={
        <div className="relative w-full sm:w-52">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder="Find a model" aria-label="Find a model" className="pl-9" />
        </div>
      }
    >
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        {rated && <Segmented
          label="View"
          value={view}
          options={VIEWS}
          onChange={(v) => {
            setAll(false);
            patch(v === "time" ? { view: v, sort: "release", way: "down" } : { view: v, ...(view === "time" ? { sort: "intelligence", way: "down" } : {}) });
          }}
          className="mr-1.5 w-full sm:w-auto"
        />}
        <Toggle on={filters.license === "open"} onClick={() => set({ license: filters.license === "open" ? "all" : "open" })}>
          Open weights
        </Toggle>
        <Toggle on={filters.access === "free"} onClick={() => set({ access: filters.access === "free" ? "all" : "free" })}>
          Free here
        </Toggle>
        <Toggle on={filters.vision} onClick={() => set({ vision: !filters.vision })}>
          Sees images
        </Toggle>
        <MoreFilters filters={filters} set={set} sort={sort} onSort={(key) => patch({ sort: key, way: FIRST_WAY[key] })} onClear={() => set(ANY)} />
        <div className="flex w-full items-center gap-3 text-[0.8125rem] text-soft sm:ml-auto sm:w-56">
          <span className="tnum w-[5.25rem] shrink-0">{priceSaid}</span>
          <Slider
            value={[at]}
            min={0}
            max={PRICES.length}
            step={1}
            onValueChange={([v]) => set({ maxPrice: PRICES[v] ?? null })}
            aria-label="Highest price"
            aria-valuetext={filters.maxPrice === null ? priceSaid : `${priceSaid} per million tokens`}
          />
        </div>
      </div>

      {view === "map" && (
        <div className="relative">
          <ModelMap models={snapshot.models} shown={shown} selected={chosen?.id ?? null} hot={hot} onHot={setHot} onPick={setPicked} isFree={isFree} height={phone ? 340 : 452} />
          {chosen && <Picked model={chosen} free={isFree(chosen)} onClose={() => setPicked(null)} onCompare={() => toggleCompare(chosen.id)} compared={compare.includes(chosen.id)} />}
        </div>
      )}
      {view === "time" && <Timeline models={snapshot.models} shown={shown} hot={hot} onHot={setHot} onPick={open} height={phone ? 320 : 400} />}
      {view !== "list" && (
        <Legend
          className="mb-6 mt-3"
          items={[
            { label: "Open weights", color: "rgb(var(--accent))" },
            { label: "Closed", color: "rgb(var(--soft-foreground))" },
            ...(view === "map" ? [{ label: "Free here", color: "rgb(var(--accent))", shape: "ring" as const }] : []),
            { label: view === "map" ? "Best score for the price" : "Best score so far", color: "rgb(var(--foreground) / 0.62)", shape: "line" },
            { label: view === "map" ? "Up is a higher score, right a higher price per million tokens" : "Up is a higher score", color: "transparent", shape: "none" },
          ]}
        />
      )}

      <div className={cn(GRID, "min-h-8 text-[0.8125rem] text-muted-foreground")}>
        <span />
        <span aria-live="polite">{counted(found)}</span>
        <span className="hidden md:block" />
        <Head k="intelligence" label="Score" sort={sort} way={way} onSort={sortBy} />
        <Head k="price" label="Price" sort={sort} way={way} onSort={sortBy} />
        <Head k="context" label="Reads" sort={sort} way={way} onSort={sortBy} className="hidden md:flex" />
        <Head k="release" label="Released" sort={sort} way={way} onSort={sortBy} className="hidden md:flex" />
        <span />
      </div>
      <Rows rows={rows} best={top ? modelScore(top)! : 100} isFree={isFree} compare={compare} onCompare={toggleCompare} hot={hot} onHot={setHot} />
      {found.length === 0 && (
        <Empty
          title="No model fits all of these"
          actions={
            <Button size="sm" onClick={() => set(ANY)}>
              Clear all conditions
            </Button>
          }
        >
          Raise the price, switch a condition off, or look for another name.
        </Empty>
      )}
      {found.length > first && (
        <div className="mt-4 text-center">
          <Button onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${found.length}`}</Button>
        </div>
      )}
      <p className="mt-8 max-w-[70ch] text-pretty text-xs text-muted-foreground">
        Scores by{" "}
        <a href={SCORE_SOURCE.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          {SCORE_SOURCE.name}
        </a>
        , an independent index. Price per million tokens, three parts input to one part output.
      </p>

      {compare.length > 0 && <Tray ids={compare} onRemove={toggleCompare} onClear={() => patch({ compare: [] })} onCompare={() => go(compareHref(compare))} />}
    </Page>
  );
}

/** "315 models, 2 coming": what is only announced is no model one can use. */
function counted(list: CatalogModel[]): string {
  const coming = list.filter((m) => m.status === "upcoming").length;
  const here = list.length - coming;
  return `${here === 1 ? "1 model" : `${here} models`}${coming ? `, ${coming} coming` : ""}`;
}

function Head({ k, label, sort, way, onSort, className }: { k: SortKey; label: string; sort: SortKey; way: "up" | "down"; onSort: (k: SortKey) => void; className?: string }) {
  const on = sort === k;
  const Icon = way === "down" ? ChevronDown : ArrowUp;
  return (
    <button
      type="button"
      onClick={() => onSort(k)}
      aria-label={`Sort by ${label.toLowerCase()}${on ? `, now ${way === "down" ? "from the top" : "from the bottom"}` : ""}`}
      className={cn("flex min-h-8 items-center justify-end gap-0.5 rounded-md hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60", on && "text-foreground", className)}
    >
      {on && <Icon className="-ml-4 size-3.5 shrink-0" aria-hidden />}
      {label}
    </button>
  );
}

const priceOf = (m: CatalogModel) => (m.status === "upcoming" ? "Not out" : blendedPrice(m) === 0 ? "Free" : formatUSD(blendedPrice(m)));

function Rows({ rows, best, isFree, compare, onCompare, hot, onHot }: { rows: CatalogModel[]; best: number; isFree: (m: CatalogModel) => boolean; compare: string[]; onCompare: (id: string) => void; hot: string | null; onHot: (id: string | null) => void }) {
  const list = useGlide<HTMLOListElement>(rows.map((m) => m.id).join("|"));
  return (
    <ol ref={list} aria-label="Models" className="grid gap-px" onPointerLeave={() => onHot(null)}>
      {rows.map((m, i) => (
        <li key={m.id} data-key={m.id} onPointerEnter={() => onHot(m.id)}>
          <Row model={m} n={i + 1} best={best} free={isFree(m)} compared={compare.includes(m.id)} onCompare={onCompare} hot={hot === m.id} />
        </li>
      ))}
    </ol>
  );
}

const Row = React.memo(function Row({ model: m, n, best, free, compared, onCompare, hot }: { model: CatalogModel; n: number; best: number; free: boolean; compared: boolean; onCompare: (id: string) => void; hot: boolean }) {
  const score = modelScore(m);
  const tag = m.status === "deprecated" ? "no longer served" : m.status === "upcoming" ? "coming" : isNewModel(m) ? "new" : null;
  return (
    <div className={cn(GRID, "group relative -mx-2.5 min-h-10 rounded-lg px-2.5 text-sm transition-colors hover:bg-surface-2 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring/60", hot && "bg-surface-2")}>
      <span className="tnum text-right text-xs text-muted-foreground">{n}</span>
      <span className="flex min-w-0 items-baseline gap-2">
        {/* The whole row is the link; the button at its end lies over it. */}
        <AppLink href={modelHref(m.id)} prefetch={false} className="truncate after:absolute after:inset-0 focus-visible:outline-none">
          {m.name}
        </AppLink>
        <span className="hidden shrink-0 text-xs text-muted-foreground lg:inline">{m.provider}</span>
        {free && <span className="hidden shrink-0 text-xs text-accent sm:inline">free here</span>}
        {tag && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{tag}</span>}
      </span>
      <span aria-hidden className="hidden h-[7px] overflow-hidden rounded bg-surface-3 md:block">
        <span className="block h-full rounded bg-chart-1" style={{ width: `${((score ?? 0) / best) * 100}%` }} />
      </span>
      <span className="tnum text-right font-medium">
        {score ?? (
          <span className="font-normal text-muted-foreground">
            <span aria-hidden title="Not rated yet">
              –
            </span>
            <span className="sr-only">Not rated yet</span>
          </span>
        )}
      </span>
      <span className="tnum text-right text-soft">{priceOf(m)}</span>
      <span className="tnum hidden text-right text-muted-foreground md:block">{formatContext(m.contextWindow)}</span>
      <span className="hidden text-right text-xs text-muted-foreground md:block">{dated(m.releaseDate, "month")}</span>
      <IconButton
        label={compared ? "Leave out of the comparison" : "Add to compare"}
        aria-label="Add to compare"
        on={compared}
        side="left"
        onClick={() => onCompare(m.id)}
        className={cn("relative z-[1]", compared ? "text-action" : "opacity-60 group-hover:opacity-100 focus-visible:opacity-100")}
      >
        <GitCompareArrows />
      </IconButton>
    </div>
  );
});

/** What was picked on the map, with what one can do with it. */
function Picked({ model: m, free, onClose, onCompare, compared }: { model: CatalogModel; free: boolean; onClose: () => void; onCompare: () => void; compared: boolean }) {
  return (
    <section
      aria-label={m.name}
      className="absolute bottom-3 right-3 z-20 w-64 rounded-xl border border-border-strong bg-surface px-3.5 py-3 text-sm animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none md:bottom-10 md:right-3.5"
    >
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 truncate font-medium">{m.name}</h2>
        <IconButton label="Close" onClick={onClose} className="-mr-1.5 -mt-1.5 size-7">
          <X />
        </IconButton>
      </div>
      <p className="text-xs text-muted-foreground">
        {m.provider}, {m.license === "open" ? "open weights" : "closed"}
        {free && <span className="text-accent">, free here</span>}
      </p>
      <p className="tnum my-2.5 flex gap-4">
        <span>
          <b className="font-medium">{modelScore(m)}</b> <span className="text-xs text-muted-foreground">score</span>
        </span>
        <span>
          <b className="font-medium">{formatUSD(blendedPrice(m))}</b> <span className="text-xs text-muted-foreground">per million</span>
        </span>
      </p>
      <div className="flex gap-1.5">
        <Button size="sm" asChild>
          <AppLink href={modelHref(m.id)}>Open</AppLink>
        </Button>
        <Button size="sm" asChild>
          <AppLink href={`/chat?model=${encodeURIComponent(m.id)}`} prefetch={false}>
            Chat
          </AppLink>
        </Button>
        <Button size="sm" onClick={onCompare} aria-pressed={compared}>
          {compared ? "Added" : "Compare"}
        </Button>
      </div>
    </section>
  );
}

/** What was put aside for a comparison, always in reach. */
function Tray({ ids, onRemove, onClear, onCompare }: { ids: string[]; onRemove: (id: string) => void; onClear: () => void; onCompare: () => void }) {
  return (
    <div className="sticky bottom-4 z-30 mt-6 flex justify-center">
      <section aria-label="For comparison" className="flex max-w-full flex-wrap items-center gap-2 rounded-xl border border-border-strong bg-surface p-2 pl-3.5 text-sm shadow-pop">
        {ids.map((id) => {
          const name = getModelById(id)?.name;
          return (
            name && (
              <span key={id} className="flex items-center gap-1 rounded-md bg-surface-2 py-0.5 pl-2 pr-0.5">
                <span className="max-w-40 truncate">{name}</span>
                <button type="button" aria-label={`Leave ${name} out`} onClick={() => onRemove(id)} className="grid size-6 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                  <X className="size-3.5" aria-hidden />
                </button>
              </span>
            )
          );
        })}
        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
        <Button size="sm" variant="primary" onClick={onCompare}>
          Compare
        </Button>
      </section>
    </div>
  );
}
