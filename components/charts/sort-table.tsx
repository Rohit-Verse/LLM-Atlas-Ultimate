"use client";

import * as React from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useGlide } from "@/lib/hooks/use-glide";
import { cn } from "@/lib/utils";

export interface SortColumn {
  label: React.ReactNode;
  /** Right aligned, and sorted from the largest first. */
  numeric?: boolean;
}

export interface SortRow {
  id: string;
  cells: {
    /** What it is sorted by. Nothing goes last, whichever way. */
    value: string | number | null;
    show?: React.ReactNode;
  }[];
}

/** A table the reader can put in order: click a heading, again to turn it round, a third time to undo. */
export function SortTable({ columns, rows, label, className }: { columns: SortColumn[]; rows: SortRow[]; label?: string; className?: string }) {
  const [sort, setSort] = React.useState<{ col: number; down: boolean } | null>(null);
  const shown = React.useMemo(() => {
    if (!sort) return rows;
    const { col, down } = sort;
    return [...rows].sort((a, b) => {
      const x = a.cells[col]?.value ?? null;
      const y = b.cells[col]?.value ?? null;
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      const by = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return down ? -by : by;
    });
  }, [rows, sort]);
  const body = useGlide<HTMLTableSectionElement>(shown.map((r) => r.id).join("|"));

  const next = (col: number) =>
    setSort((s) => {
      const first = !!columns[col].numeric;
      if (s?.col !== col) return { col, down: first };
      return s.down === first ? { col, down: !first } : null;
    });

  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full border-collapse text-sm" aria-label={label}>
        <thead>
          <tr className="border-b border-border">
            {columns.map((c, i) => {
              const on = sort?.col === i;
              const Arrow = on && !sort.down ? ArrowUp : ArrowDown;
              return (
                <th key={i} scope="col" aria-sort={on ? (sort.down ? "descending" : "ascending") : "none"} className={cn("p-0 font-medium", c.numeric ? "text-right" : "text-left")}>
                  <button
                    type="button"
                    onClick={() => next(i)}
                    className={cn(
                      "group/th inline-flex min-h-9 w-full items-center gap-1 rounded-md px-2.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60",
                      c.numeric && "flex-row-reverse",
                      on && "text-foreground",
                    )}
                  >
                    <span className={c.numeric ? "text-right" : "text-left"}>{c.label}</span>
                    <Arrow aria-hidden className={cn("size-3.5 shrink-0", !on && "opacity-0 transition-opacity group-hover/th:opacity-50")} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={body}>
          {shown.map((r) => (
            <tr key={r.id} data-key={r.id} className="border-b border-border last:border-0">
              {r.cells.map((c, i) => (
                <td key={i} className={cn("px-2.5 py-2 align-top", columns[i]?.numeric ? "tnum whitespace-nowrap text-right" : "text-left", i === 0 && "font-medium")}>
                  {c.show ?? c.value ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The number a cell starts with: "$0.60 per million" is 0.6, "200K" is 200,000. Null when it is text. */
export function numberIn(text: string): number | null {
  const m = /^[~≈<>≤≥±]?\s*([-−+]?)\s*[$€£₹]?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*(k|m|bn?|t)?(?![a-z\d.:/-])/i.exec(text.trim());
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, "")) * ({ k: 1e3, m: 1e6, b: 1e9, bn: 1e9, t: 1e12 }[m[3]?.toLowerCase() ?? ""] ?? 1);
  return m[1] === "-" || m[1] === "−" ? -n : n;
}
