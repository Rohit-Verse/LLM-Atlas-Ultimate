"use client";

import * as React from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented, Toggle } from "@/components/ui/segmented";
import type { NewsFilterState, NewsSort, NewsSourceSummary } from "@/lib/news/types";

const SORTS = [
  { value: "top", label: "Most important" },
  { value: "latest", label: "Newest" },
  { value: "corroborated", label: "Most reported" },
] as const satisfies readonly { value: NewsSort; label: string }[];

function Check({ label, note, on, set }: { label: string; note?: React.ReactNode; on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm">
      <Checkbox checked={on} onCheckedChange={(v) => set(v === true)} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {note !== undefined && <span className="tnum text-xs text-muted-foreground">{note}</span>}
    </label>
  );
}

export function MoreFilters({
  filters,
  set,
  sources,
  counts,
  onClear,
}: {
  filters: NewsFilterState;
  set: (patch: Partial<NewsFilterState>) => void;
  sources: readonly NewsSourceSummary[];
  counts: Record<string, number>;
  onClear: () => void;
}) {
  const on = [filters.verifiedOnly, filters.savedOnly, filters.imagesOnly, filters.sort !== "top", filters.sources.length > 0].filter(Boolean).length;
  const from = sources.filter((s) => s.count > 0 || filters.sources.includes(s.id));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Toggle on={on > 0}>
          <SlidersHorizontal aria-hidden />
          {on ? `More, ${on} on` : "More"}
        </Toggle>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-1rem))] space-y-4" aria-label="More conditions">
        <Segmented label="Order" value={filters.sort === "verified" ? "corroborated" : filters.sort} onChange={(sort) => set({ sort })} options={SORTS} className="flex [&_button]:px-2" />
        <div>
          <Check label="Only what is confirmed" on={filters.verifiedOnly} set={(verifiedOnly) => set({ verifiedOnly })} />
          <Check label="Only what I saved" on={filters.savedOnly} set={(savedOnly) => set({ savedOnly })} />
          <Check label="Only with a picture" on={filters.imagesOnly} set={(imagesOnly) => set({ imagesOnly })} />
        </div>
        <fieldset>
          <legend className="mb-1 text-sm text-muted-foreground">From</legend>
          <div className="max-h-48 overflow-y-auto pr-1">
            {from.map((s) => (
              <Check key={s.id} label={s.name} note={counts[s.id] ?? 0} on={filters.sources.includes(s.id)} set={(yes) => set({ sources: yes ? [...filters.sources, s.id] : filters.sources.filter((x) => x !== s.id) })} />
            ))}
          </div>
        </fieldset>
        <Button size="sm" onClick={onClear}>
          Clear all conditions
        </Button>
      </PopoverContent>
    </Popover>
  );
}
