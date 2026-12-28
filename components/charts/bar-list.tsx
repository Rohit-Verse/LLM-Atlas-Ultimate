"use client";

import * as React from "react";
import { useGlide } from "@/lib/hooks/use-glide";
import { cn } from "@/lib/utils";

export interface BarRow {
  id: string;
  label: string;
  /** Before the label: the mark of who made it. */
  mark?: React.ReactNode;
  /** Length of the bar, against `max`. */
  value: number;
  /** The value as it is read. The bare number when left out. */
  shown?: string;
  /** Quiet, at the end: a price, a date. */
  note?: React.ReactNode;
  /** `quiet` for a row that is there to be compared against, `action` for the chosen one. */
  tone?: "quiet" | "action";
  onClick?: () => void;
}

/**
 * Things ranked by one number. A row slides to its new place when the order
 * changes, and its bar grows to its new length.
 */
export function BarList({
  rows,
  max,
  ranked = true,
  label,
  className,
}: {
  rows: BarRow[];
  /** The end of the scale. The largest value when left out. */
  max?: number;
  /** Number the rows from 1. */
  ranked?: boolean;
  /** What is ranked, for a screen reader. */
  label: string;
  className?: string;
}) {
  const list = useGlide<HTMLUListElement>(rows.map((r) => r.id).join("|"));
  const top = max ?? Math.max(...rows.map((r) => r.value), 1e-9);
  const noted = rows.some((r) => r.note !== undefined);
  // As wide as the longest one, so that every bar starts and ends at the same place.
  const wide = (of: (r: BarRow) => unknown) => `${Math.max(3, ...rows.map((r) => String(of(r) ?? "").length)) * 0.62}em`;
  const figures = wide((r) => r.shown ?? r.value);
  const notes = rows.every((r) => typeof r.note !== "object") ? wide((r) => r.note) : "minmax(3.5rem,auto)";
  return (
    <ul
      style={{ "--cols": `${figures}${noted ? ` ${notes}` : ""}` } as React.CSSProperties}
      ref={list}
      aria-label={label}
      className={cn("grid gap-px", className)}
    >
      {rows.map((r, i) => {
        const Row = r.onClick ? "button" : "div";
        return (
          <li key={r.id} data-key={r.id}>
            <Row
              {...(r.onClick ? { type: "button" as const, onClick: r.onClick } : {})}
              className={cn(
                "-mx-2.5 grid min-h-10 w-[calc(100%+1.25rem)] items-center gap-3 rounded-lg px-2.5 text-left",
                noted ? "grid-cols-[minmax(0,1fr)_14%_var(--cols)] sm:grid-cols-[minmax(0,1fr)_28%_var(--cols)]" : "grid-cols-[minmax(0,1fr)_24%_var(--cols)] sm:grid-cols-[minmax(0,1fr)_34%_var(--cols)]",
                r.onClick && "transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              )}
            >
              <span className="flex min-w-0 items-baseline gap-2.5">
                {ranked && <span className="tnum w-4 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>}
                {r.mark && <span className="self-center">{r.mark}</span>}
                <span className="truncate">{r.label}</span>
              </span>
              <span aria-hidden className="h-[7px] overflow-hidden rounded bg-surface-3">
                <span
                  className={cn(
                    "block h-full rounded transition-[width] duration-300 ease-atlas",
                    r.tone === "quiet" ? "bg-muted-foreground" : r.tone === "action" ? "bg-action" : "bg-chart-1",
                  )}
                  style={{ width: `${Math.max(0, Math.min(100, (r.value / top) * 100))}%` }}
                />
              </span>
              <span className="tnum min-w-6 text-right font-medium">{r.shown ?? r.value}</span>
              {noted && <span className="tnum text-right text-xs text-muted-foreground">{r.note}</span>}
            </Row>
          </li>
        );
      })}
    </ul>
  );
}
