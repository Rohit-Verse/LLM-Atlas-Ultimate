"use client";

/** Rated models by the day they came out. The line is the best score there was until then. */

import * as React from "react";
import { BestLine, Names, Plot, type Mark } from "@/components/charts/plot";
import { placeLabels } from "@/lib/charts/labels";
import { isSelectable, modelScore, type CatalogModel } from "@/lib/catalog";
import { useWidth } from "@/lib/hooks/use-width";
import { bestSoFar, dated } from "@/lib/models/view";
import { cn } from "@/lib/utils";

const EDGE = { left: 46, right: 104, top: 24, bottom: 36 };
const DAY = 86_400_000;

type Point = Mark & { model: CatalogModel };

export function Timeline({
  models,
  shown,
  hot,
  onHot,
  onPick,
  height,
}: {
  models: readonly CatalogModel[];
  shown?: ReadonlySet<string>;
  hot: string | null;
  onHot: (id: string | null) => void;
  onPick: (id: string) => void;
  height: number;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const list = React.useMemo(
    () =>
      models
        .filter((m) => isSelectable(m) && modelScore(m) !== undefined && Number.isFinite(Date.parse(m.releaseDate)))
        .sort((a, b) => Date.parse(a.releaseDate) - Date.parse(b.releaseDate)),
    [models],
  );

  const plan = React.useMemo(() => {
    if (!width || !list.length) return null;
    const t0 = Date.parse(list[0].releaseDate) - 7 * DAY;
    const t1 = Date.parse(list[list.length - 1].releaseDate) + 7 * DAY;
    const scores = list.map((m) => modelScore(m)!);
    const s0 = Math.max(0, Math.min(...scores) - 6);
    const s1 = Math.max(...scores) + 5;
    const right = width < 560 ? 24 : EDGE.right;
    const x = (t: number) => EDGE.left + ((t - t0) / (t1 - t0)) * (width - EDGE.left - right);
    const y = (s: number) => height - EDGE.bottom - ((s - s0) / (s1 - s0)) * (height - EDGE.top - EDGE.bottom);
    const points: Point[] = list.map((model) => ({ id: model.id, model, x: x(Date.parse(model.releaseDate)), y: y(modelScore(model)!) }));
    const byId = new Map(points.map((p) => [p.id, p]));
    const best = bestSoFar(list).map((m) => byId.get(m.id)!);

    const months: { at: number; text: string }[] = [];
    const first = new Date(t0);
    for (let n = 1; ; n++) {
      const t = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + n, 1);
      if (t > t1) break;
      const d = new Date(t);
      months.push({ at: x(t), text: d.toLocaleDateString("en-GB", { month: "short", year: d.getUTCMonth() === 0 ? "numeric" : undefined, timeZone: "UTC" }) });
    }
    const every = Math.max(1, Math.ceil(months.length / (width / 84)));
    return {
      points,
      best,
      line: `${best.map((p, i) => (i ? `H${p.x.toFixed(1)}V${p.y.toFixed(1)}` : `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`)).join("")}H${(width - right + 12).toFixed(1)}`,
      months: months.filter((_, i) => i % every === 0),
      scores: [10, 20, 30, 40, 50, 60, 70, 80, 90].filter((s) => s > s0 && s < s1).map((s) => ({ at: y(s), text: String(s) })),
    };
  }, [width, height, list]);

  const visible = React.useMemo(() => plan?.points.filter((p) => !shown || shown.has(p.id)) ?? [], [plan, shown]);
  const labels = React.useMemo(
    () =>
      plan
        ? placeLabels(
            [...plan.best].reverse().filter((p) => !shown || shown.has(p.id)).map((p) => ({ id: p.id, x: p.x, y: p.y, text: p.model.name })),
            plan.points,
            { width, height, letter: 6.7, bottom: 30, start: 40, side: "end" },
          )
        : [],
    [plan, shown, width, height],
  );

  return (
    <Plot
      marks={visible}
      boxRef={box}
      width={width}
      height={height}
      hot={hot}
      onHot={onHot}
      onPick={onPick}
      label={`Score of ${list.length} rated models by the day they came out, with the best score so far. The arrow keys go from one model to the next, Enter opens it.`}
      describe={({ model: m }) => ({ title: m.name, note: `Score ${modelScore(m)}, ${dated(m.releaseDate)}` })}
    >
      {plan && (
        <svg viewBox={`0 0 ${width} ${height}`} aria-hidden className="absolute inset-0 size-full">
          <g className="tnum fill-muted-foreground text-xs">
            {plan.scores.map((s) => (
              <React.Fragment key={s.text}>
                <path d={`M40 ${s.at}H${width - 14}`} className="stroke-border" />
                <text x={14} y={s.at + 4}>
                  {s.text}
                </text>
              </React.Fragment>
            ))}
            {plan.months.map((m) => (
              <text key={m.at} x={m.at} y={height - 12} textAnchor="middle">
                {m.text}
              </text>
            ))}
          </g>
          <BestLine d={plan.line} />
          {plan.points.map((p) => (
            <circle
              key={p.id}
              cx={p.x}
              cy={p.y}
              r={p.id === hot ? 7.5 : 5}
              strokeWidth={2}
              className={cn(
                "stroke-surface transition-[r,opacity] duration-150 ease-atlas",
                p.model.license === "open" ? "fill-accent" : "fill-soft",
                shown && !shown.has(p.id) && "opacity-10",
              )}
            />
          ))}
          <Names names={labels} />
        </svg>
      )}
    </Plot>
  );
}
