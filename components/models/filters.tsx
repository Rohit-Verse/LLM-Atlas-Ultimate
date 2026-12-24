"use client";

/** The conditions one needs now and then. The common ones are on the page itself. */

import * as React from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Toggle } from "@/components/ui/segmented";
import { brandProviders } from "@/lib/catalog";
import { hiddenFilters, type Filters, type SortKey } from "@/lib/models/view";

const CAN = [
  ["reasoning", "Thinks before it answers"],
  ["tools", "Uses tools"],
  ["draws", "Makes images"],
  ["caching", "Cheaper for repeated input"],
] as const;

const READS = [
  [0, "Any length"],
  [32_768, "32K tokens or more"],
  [128_000, "128K tokens or more"],
  [200_000, "200K tokens or more"],
  [1_000_000, "1M tokens or more"],
] as const;

const SORTS: [SortKey, string][] = [
  ["intelligence", "Score"],
  ["price", "Price"],
  ["context", "Reads at once"],
  ["release", "Newest"],
  ["arena", "People’s votes"],
  ["name", "Name"],
];

function Check({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm">
      <Checkbox checked={on} onCheckedChange={(v) => set(v === true)} />
      <span className="min-w-0 truncate">{label}</span>
    </label>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string | number, string])[] }) {
  const id = React.useId();
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
      <span id={id} className="text-muted-foreground">
        {label}
      </span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-labelledby={id} className="h-8">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([v, text]) => (
            <SelectItem key={v} value={String(v)}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function MoreFilters({ filters, set, sort, onSort, onClear }: { filters: Filters; set: (patch: Partial<Filters>) => void; sort: SortKey; onSort: (key: SortKey) => void; onClear: () => void }) {
  const count = hiddenFilters(filters);
  const makers = brandProviders();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Toggle on={count > 0}>
          <SlidersHorizontal aria-hidden />
          {count ? `More, ${count} on` : "More"}
        </Toggle>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-4" aria-label="More conditions">
        <div>
          {CAN.map(([key, label]) => (
            <Check key={key} label={label} on={filters[key]} set={(on) => set({ [key]: on })} />
          ))}
          <Check label="Needs your own key" on={filters.access === "byok"} set={(on) => set({ access: on ? "byok" : "all" })} />
          <Check label="Closed weights" on={filters.license === "proprietary"} set={(on) => set({ license: on ? "proprietary" : "all" })} />
          <Check label="Also what is no longer served" on={filters.retired} set={(retired) => set({ retired })} />
        </div>
        <div className="grid gap-2">
          <Pick label="Reads at once" value={String(filters.minContext)} onChange={(v) => set({ minContext: Number(v) })} options={READS} />
          <Pick label="Sorted by" value={sort} onChange={(v) => onSort(v as SortKey)} options={SORTS} />
        </div>
        <fieldset>
          <legend className="mb-1 text-sm text-muted-foreground">Made by</legend>
          <div className="max-h-44 overflow-y-auto">
            {makers.map((m) => (
              <Check key={m} label={m} on={filters.makers.includes(m)} set={(on) => set({ makers: on ? [...filters.makers, m] : filters.makers.filter((x) => x !== m) })} />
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
