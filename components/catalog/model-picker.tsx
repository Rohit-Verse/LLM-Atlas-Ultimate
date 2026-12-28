"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { MakerMark } from "@/components/brand/maker-mark";
import { Check, ChevronDown, Cpu, LayoutGrid, Plus, Sparkles, X } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { blendedPrice, getModelById, isNewModel, modelScore, PROVIDERS } from "@/lib/catalog";
import { modelAvailability } from "@/lib/catalog/availability";
import { pickerSections, type PickerCapabilities } from "@/lib/catalog/picker";
import { NOT_RATED } from "@/lib/catalog/score";
import type { BrowseRow } from "@/lib/catalog/search";
import type { ProviderId } from "@/lib/catalog/types";
import { useCatalogSnapshotLive } from "@/lib/hooks/use-catalog-snapshot";
import { laneHeadroom, useQuota } from "@/lib/hooks/use-quota";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { useKeysStore } from "@/lib/store/keys-store";
import { useUIStore } from "@/lib/store/ui-store";
import { cn, formatUSD } from "@/lib/utils";

// The one model list: the same in every message box, every page and the search.
// What it offers and in which order is decided in `lib/catalog/picker.ts`.

// All of them, with filters. Fetched when somebody asks for it.
const ModelBrowser = dynamic(() => import("@/components/catalog/model-browser").then((m) => m.ModelBrowser), { ssr: false });

/* ------------------------------------------------------------------ */
/* The list                                                            */
/* ------------------------------------------------------------------ */

/** For the popover around a `ModelList`: it scrolls inside, under a search field that stays. */
export const MODEL_POPOVER = "flex max-h-[min(30rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] flex-col overflow-hidden p-0";

export interface ModelListProps {
  /** Currently-chosen model(s). Rows in here have a tick. */
  selected: readonly string[];
  onPick: (id: string) => void;
  /** Only offer models with these capabilities. */
  require?: PickerCapabilities;
  /** Leave out what is chosen instead of ticking it (multi-select). */
  hideSelected?: boolean;
  /** Called after a pick, e.g. to close the popover. */
  onAfterPick?: () => void;
  /** Copy for the search field. */
  placeholder?: string;
  className?: string;
}

/** Search, the short lists, and the way to all of them. */
export function ModelList({ selected, onPick, require, hideSelected, onAfterPick, placeholder = "Find a model", className }: ModelListProps) {
  const [query, setQuery] = React.useState("");
  // Enter takes the first of what was found: what had the mark before may not be in the list any more.
  const [marked, setMarked] = React.useState("");
  const list = React.useRef<HTMLDivElement>(null);
  const [browsing, setBrowsing] = React.useState(false);
  const [total, setTotal] = React.useState(0);
  // The input stays instant while the (capped) result list catches up.
  const deferredQuery = React.useDeferredValue(query);

  React.useEffect(() => {
    if (deferredQuery.trim()) setMarked(list.current?.querySelector("[cmdk-item]")?.getAttribute("data-value") ?? "");
  }, [deferredQuery]);

  const pick = React.useCallback(
    (id: string) => {
      onPick(id);
      setQuery("");
      onAfterPick?.();
    },
    [onPick, onAfterPick],
  );

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      {/* `shouldFilter={false}`: filtering is ours, and cmdk's would score every row again on each key. */}
      <Command shouldFilter={false} value={marked} onValueChange={setMarked} className="h-auto min-h-0 flex-1 rounded-none">
        <CommandInput placeholder={placeholder} value={query} onValueChange={setQuery} />
        <CommandList ref={list} className="max-h-none min-h-0 flex-1 p-1.5">
          <ModelSections selected={selected} onPick={pick} query={deferredQuery} require={require} hideSelected={hideSelected} onCounts={setTotal} />
        </CommandList>
      </Command>
      <button
        type="button"
        onClick={() => setBrowsing(true)}
        className="flex h-10 shrink-0 items-center gap-2 border-t border-border px-4 text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:bg-surface-2 focus-visible:text-foreground focus-visible:outline-none"
      >
        <LayoutGrid className="size-4" aria-hidden />
        {total > 0 ? `All ${total} models` : "All models"}
      </button>
      {browsing && <ModelBrowser open={browsing} onOpenChange={setBrowsing} activeModelId={selected[0] ?? ""} onPick={pick} />}
    </div>
  );
}

export interface ModelSectionsProps {
  selected: readonly string[];
  onPick: (id: string) => void;
  /** The search text, supplied by whoever owns the input. */
  query?: string;
  require?: PickerCapabilities;
  hideSelected?: boolean;
  /** How many models there are in all, for the way to them. */
  onCounts?: (total: number) => void;
}

/**
 * The lists alone. The command palette has its own `<Command>` and its own
 * input, and a second one inside it would break the arrow keys.
 */
export function ModelSections({ selected, onPick, query = "", require, hideSelected, onCounts }: ModelSectionsProps) {
  const snapshot = useCatalogSnapshotLive();
  const env = useRouteEnv();
  const { lanes } = useQuota();
  const recentIds = useUIStore((s) => s.recentModelIds);
  const setKeyModalOpen = useKeysStore((s) => s.setKeyModalOpen);

  const sections = React.useMemo(
    () => pickerSections(env, { query, recentIds, require, exclude: hideSelected ? selected : [] }),
    // The catalogue is read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, env, query, recentIds, require, hideSelected, selected],
  );
  const { auto, recent, free, own, counts } = sections;
  React.useEffect(() => onCounts?.(counts.total), [onCounts, counts.total]);

  const pick = React.useCallback(
    (id: string) => {
      onPick(id);
      // Straight to where the key goes, for the provider that can serve this model.
      const model = getModelById(id);
      const availability = model && env ? modelAvailability(model, env) : null;
      if (availability?.kind === "needs_key") setKeyModalOpen(true, availability.providers[0]);
    },
    [onPick, env, setKeyModalOpen],
  );

  // Not known yet which providers have a key. Every row would say something
  // about money that may be wrong.
  if (!env) return <ListSkeleton />;
  if (!auto && !recent.length && !free.length && !own.length) {
    return <CommandEmpty>{query.trim() ? `No model called “${query.trim()}”.` : "No model fits here."}</CommandEmpty>;
  }

  const rows = (list: BrowseRow[]) =>
    list.map((r) => {
      const head = r.availability.kind === "free" ? laneHeadroom(lanes, r.availability.route.provider) : null;
      return <ModelRow key={r.model.id} row={r} active={selected.includes(r.model.id)} onPick={pick} left={head?.low ? head.remaining : undefined} />;
    });

  return (
    <>
      {auto && (
        <CommandGroup>
          <CommandItem value={auto.model.id} onSelect={() => pick(auto.model.id)} className="gap-3">
            <Sparkles aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{auto.model.name}</span>
              <span className="block truncate text-xs text-muted-foreground">Picks the fastest one that can do the job</span>
            </span>
            <Tick on={selected.includes(auto.model.id)} />
          </CommandItem>
        </CommandGroup>
      )}
      {recent.length > 0 && <CommandGroup heading="Used lately">{rows(recent)}</CommandGroup>}
      {free.length > 0 && <CommandGroup heading="Free here">{rows(free)}</CommandGroup>}
      {own.length > 0 && <CommandGroup heading="With your own key">{rows(own)}</CommandGroup>}
    </>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-1 p-1.5" aria-label="Loading the models" role="status">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex h-12 items-center justify-between px-2.5">
          <span className="space-y-1.5">
            <span className="block h-3 w-32 rounded bg-surface-3" />
            <span className="block h-2.5 w-20 rounded bg-surface-2" />
          </span>
          <span className="h-3 w-12 rounded bg-surface-2" />
        </div>
      ))}
    </div>
  );
}

/** Keeps its place when it is off, so the numbers beside it stay in one column. */
const Tick = ({ on }: { on: boolean }) => <Check className={cn("!text-foreground", !on && "invisible")} aria-label={on ? "In use" : undefined} aria-hidden={!on} />;

const ModelRow = React.memo(function ModelRow({
  row: { model, availability },
  active,
  onPick,
  left,
}: {
  row: BrowseRow;
  active: boolean;
  onPick: (id: string) => void;
  /** Free answers left before the limit, when they are running out. */
  left?: number;
}) {
  const score = modelScore(model);
  const about = [`by ${model.provider}`, isNewModel(model) && "new", model.modalities.includes("vision") && "sees images"].filter(Boolean);
  return (
    <CommandItem value={model.id} onSelect={() => onPick(model.id)} className="gap-3">
      <MakerMark maker={model.provider} size={20} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{model.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{about.join(", ")}</span>
      </span>
      <span className="tnum shrink-0 text-right text-xs text-muted-foreground">
        <span className="block">{score === undefined ? NOT_RATED : `Score ${score}`}</span>
        {availability.kind === "free" ? (
          left !== undefined ? (
            <span className="block text-warning">{left.toLocaleString("en-US")} left today</span>
          ) : (
            <span className="block text-accent">Free here</span>
          )
        ) : (
          <span className="block" title="Per million tokens, three parts input to one part output">
            {formatUSD(blendedPrice(model))}
          </span>
        )}
      </span>
      <Tick on={active} />
    </CommandItem>
  );
});

/** "OpenRouter", "OpenRouter or Groq": the providers whose key would unlock a model. */
function keyProviderNames(providers: readonly ProviderId[]): string {
  const names = providers.map((id) => PROVIDERS[id]?.name ?? id);
  if (names.length === 0) return "own";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/* ------------------------------------------------------------------ */
/* Single-select                                                       */
/* ------------------------------------------------------------------ */

export interface ModelPickerProps {
  value: string;
  onChange: (id: string) => void;
  require?: PickerCapabilities;
  disabled?: boolean;
  /** Shown when nothing is selected. */
  placeholder?: string;
  className?: string;
  align?: "start" | "center" | "end";
  /** Just the name, for a message box that has its own frame. */
  quiet?: boolean;
  /** Under the list, e.g. how hard the model should think. */
  footer?: React.ReactNode;
}

/** A trigger button that opens the shared list. */
export function ModelPicker({
  value,
  onChange,
  require,
  disabled,
  placeholder = "Pick a model",
  className,
  align = "start",
  quiet = false,
  footer,
}: ModelPickerProps) {
  const snapshot = useCatalogSnapshotLive();
  const [open, setOpen] = React.useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const active = React.useMemo(() => getModelById(value), [value, snapshot]);
  const selected = React.useMemo(() => (value ? [value] : []), [value]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={quiet ? `Model: ${active?.name ?? placeholder}` : undefined}
          className={cn(
            "inline-flex h-9 min-w-0 items-center gap-1.5 rounded-lg px-2.5 text-sm transition-colors disabled:opacity-50",
            quiet
              ? "text-muted-foreground hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2"
              : "border border-border bg-surface hover:border-border-strong",
            className,
          )}
        >
          {!quiet && <Cpu className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="truncate">{active?.name ?? placeholder}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className={MODEL_POPOVER}>
        <ModelList
          selected={selected}
          onPick={onChange}
          onAfterPick={() => setOpen(false)}
          require={require}
        />
        {footer}
      </PopoverContent>
    </Popover>
  );
}

/* ------------------------------------------------------------------ */
/* Selected chips                                                      */
/* ------------------------------------------------------------------ */

export interface SelectedModelChipProps {
  modelId: string;
  onRemove?: (id: string) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * One chosen model, as a removable chip.
 *
 * Renders nothing for an id the catalog no longer has: a sync can retire a model
 * out from under a persisted selection, and the surfaces heal that separately.
 */
export function SelectedModelChip({
  modelId,
  onRemove,
  disabled,
  className,
}: SelectedModelChipProps) {
  const snapshot = useCatalogSnapshotLive();
  const env = useRouteEnv();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const model = React.useMemo(() => getModelById(modelId), [modelId, snapshot]);
  if (!model) return null;

  const availability = env ? modelAvailability(model, env) : undefined;
  const kind = availability?.kind;
  const free = kind === "free";

  return (
    <span
      className={cn("inline-flex h-8 min-w-0 items-center gap-1 rounded-full border border-border-strong pl-3 pr-1 text-sm", !onRemove && "pr-3", className)}
      title={
        free
          ? `${model.name} runs free on Atlas.`
          : availability?.kind === "needs_key"
            ? `${model.name} needs your ${keyProviderNames(availability.providers)} key.`
            : `${model.name} is billed to your key.`
      }
    >
      <span className="truncate">{model.name}</span>
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(modelId)}
          disabled={disabled}
          aria-label={`Remove ${model.name}`}
          className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-50"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Multi-select                                                        */
/* ------------------------------------------------------------------ */

export interface ModelMultiPickerProps {
  selected: string[];
  onToggle: (id: string) => void;
  require?: PickerCapabilities;
  disabled?: boolean;
  /** Refuse to add past this many. */
  max?: number;
  /** Trigger copy when the picker is available. */
  label?: string;
  /** Trigger copy when `max` is reached. */
  fullLabel?: string;
  className?: string;
}

/**
 * The dashed "+ Add" chip Playground, Bench, Cost and Compare each had their own
 * version of. Selected models are rendered by the caller as removable chips —
 * they belong in the caller's layout, not in a popover.
 */
export function ModelMultiPicker({
  selected,
  onToggle,
  require,
  disabled,
  max,
  label = "Add model",
  fullLabel,
  className,
}: ModelMultiPickerProps) {
  const [open, setOpen] = React.useState(false);
  const full = max !== undefined && selected.length >= max;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled || full}
          title={full && max !== undefined ? `At most ${max} models.` : undefined}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border border-dashed border-border-strong px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-action hover:text-foreground disabled:opacity-50",
            className,
          )}
        >
          <Plus className="size-3" aria-hidden />
          {full ? (fullLabel ?? `${max} is the limit`) : label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={MODEL_POPOVER}>
        <ModelList
          selected={selected}
          onPick={onToggle}
          hideSelected
          require={require}
          placeholder="Add a model"
        />
      </PopoverContent>
    </Popover>
  );
}
