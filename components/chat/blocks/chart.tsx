"use client";

/** A chart an answer drew, with the numbers behind it one press away. */

import * as React from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import { ChartColumn, Table2 } from "lucide-react";
import { BarList } from "@/components/charts/bar-list";
import { Legend } from "@/components/charts/legend";
import { SortTable } from "@/components/charts/sort-table";
import { IconButton } from "@/components/ui/icon-button";
import { SERIES, seriesAt, useChartColors } from "@/lib/charts/palette";
import { chartNumber, type ChartSpec } from "@/lib/chat/chart-spec";
import { Frame } from "./frame";

const HEIGHT = 240;
/** Few enough to read as a list, with the names written out. */
const LIST = 12;
/** Points far enough apart to be marked one by one. */
const DOTS = 24;
const TIME = /^(?:(?:19|20)\d\d(?:[-/.].*)?|q[1-4]\b.*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b.*|mon|tue|wed|thu|fri|sat|sun|(?:week|day|month|year)\s*\d+)$/i;

export default function AnswerChart({ spec }: { spec: ChartSpec }) {
  const [asTable, setAsTable] = React.useState(false);
  const { unit, x, rows } = spec;
  // A fifth line is a second chart. The table has all of them.
  const drawn = spec.series.slice(0, SERIES.length);
  const single = drawn.length === 1;
  const measure = single && !/^(value|series 1)$/i.test(drawn[0]) ? drawn[0] : undefined;
  const title = spec.title ?? measure ?? "Chart";
  const asList =
    spec.type === "bar" &&
    single &&
    rows.length <= LIST &&
    rows.every((r) => Number(r[drawn[0]] ?? 0) >= 0 && !TIME.test(String(r[x])));

  return (
    <Frame label={title}>
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-medium">{title}</h3>
          {drawn.length > 1 && !asTable && <Legend className="mt-1.5" items={drawn.map((s, i) => ({ label: s, color: seriesAt(i), shape: spec.type === "line" ? "line" : "dot" }))} />}
        </div>
        <IconButton label={asTable ? "Show the chart" : "Show the numbers"} side="top" className="-my-1 -mr-1.5" onClick={() => setAsTable((v) => !v)}>
          {asTable ? <ChartColumn /> : <Table2 />}
        </IconButton>
      </div>
      {asTable ? (
        <SortTable
          label={title}
          className="-mx-2.5"
          columns={[{ label: x, numeric: spec.type === "scatter" }, ...spec.series.map((s) => ({ label: s, numeric: true }))]}
          rows={rows.map((r, i) => ({
            id: String(i),
            cells: [x, ...spec.series].map((k) => ({ value: r[k] ?? null, show: typeof r[k] === "number" ? chartNumber(r[k], k === x ? "" : unit) : r[k] })),
          }))}
        />
      ) : asList ? (
        <BarList label={title} ranked={false} rows={rows.map((r, i) => ({ id: String(i), label: String(r[x]), value: Number(r[drawn[0]] ?? 0), shown: chartNumber(Number(r[drawn[0]] ?? 0), unit) }))} />
      ) : (
        <Plot spec={spec} drawn={drawn} />
      )}
      {!asTable && spec.series.length > drawn.length && (
        <p className="mt-2 text-muted-foreground">
          Showing {drawn.length} of {spec.series.length}. The table has all of them.
        </p>
      )}
    </Frame>
  );
}

function Plot({ spec, drawn }: { spec: ChartSpec; drawn: string[] }) {
  const c = useChartColors();
  const { type, unit, x, rows } = spec;
  const text = { fill: c.axis, fontSize: 12 };
  const margin = { top: 8, right: 8, bottom: 0, left: 0 };
  const grid = <CartesianGrid vertical={type === "scatter"} stroke={c.grid} />;
  const up = <YAxis tick={text} tickLine={false} axisLine={false} width={48} tickFormatter={(n: number) => chartNumber(n, unit, true)} />;
  const across = <XAxis dataKey={x} tick={text} tickLine={false} axisLine={{ stroke: c.cursor }} minTickGap={16} />;
  const tip = <Tooltip isAnimationActive={false} cursor={type === "bar" ? { fill: c.grid, fillOpacity: 0.5 } : { stroke: c.cursor }} content={<Tip spec={spec} />} />;
  return (
    <ResponsiveContainer width="100%" height={HEIGHT}>
      {type === "line" ? (
        <LineChart data={rows} margin={margin}>
          {grid}
          {across}
          {up}
          {tip}
          {drawn.map((s, i) => (
            <Line
              key={s}
              dataKey={s}
              stroke={seriesAt(i)}
              strokeWidth={2}
              dot={rows.length <= DOTS ? { r: 3, fill: seriesAt(i), strokeWidth: 0 } : false}
              activeDot={{ r: 5, stroke: c.surface, strokeWidth: 2 }}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      ) : type === "bar" ? (
        <BarChart data={rows} margin={margin} barGap={2}>
          {grid}
          {across}
          {up}
          {tip}
          {drawn.map((s, i) => (
            <Bar key={s} dataKey={s} fill={seriesAt(i)} maxBarSize={28} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      ) : (
        <ScatterChart margin={margin}>
          {grid}
          <XAxis type="number" dataKey={x} name={x} tick={text} tickLine={false} axisLine={{ stroke: c.cursor }} tickFormatter={(n: number) => chartNumber(n, "", true)} />
          <YAxis type="number" dataKey={drawn[0]} name={drawn[0]} tick={text} tickLine={false} axisLine={false} width={48} tickFormatter={(n: number) => chartNumber(n, unit, true)} />
          {tip}
          <Scatter data={rows} fill={seriesAt(0)} stroke={c.surface} strokeWidth={2} isAnimationActive={false} />
        </ScatterChart>
      )}
    </ResponsiveContainer>
  );
}

function Tip({ spec, active, payload, label }: { spec: ChartSpec; active?: boolean; payload?: { name?: string; dataKey?: string | number; value?: number; payload?: Record<string, unknown> }[]; label?: React.ReactNode }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload ?? {};
  const name = spec.type === "scatter" ? Object.entries(row).find(([k, v]) => typeof v === "string" && k !== spec.x)?.[1] : label;
  return (
    <div className="rounded-lg border border-border-strong bg-popover px-3 py-2 text-xs shadow-float">
      {name !== undefined && <p className="mb-1 font-medium text-foreground">{String(name)}</p>}
      {payload.map((p) => {
        const i = spec.series.indexOf(String(p.dataKey));
        return (
          <p key={String(p.dataKey)} className="flex items-center gap-2 text-muted-foreground">
            {i >= 0 && spec.type !== "scatter" && <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: seriesAt(i) }} />}
            {String(p.dataKey)}
            <span className="tnum ml-auto pl-3 font-medium text-foreground">{typeof p.value === "number" ? chartNumber(p.value, i >= 0 ? spec.unit : "") : "None"}</span>
          </p>
        );
      })}
    </div>
  );
}
