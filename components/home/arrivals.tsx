"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BestLine, Names, Plot } from "@/components/charts/plot";
import { modelHref } from "@/lib/catalog/links";
import { placeLabels } from "@/lib/charts/labels";
import type { HomeModel } from "@/lib/home/data";
import { useWidth } from "@/lib/hooks/use-width";
import { navigateTo } from "@/lib/nav/document-routes";

const DAY = 86_400_000;
const when = (t: number, style: "day" | "month") => new Date(t).toLocaleDateString("en-GB", { day: style === "day" ? "numeric" : undefined, month: "short", year: style === "day" ? "numeric" : undefined, timeZone: "UTC" });

/** The rated models on the day each came out, and the best score there was until then. */
export function ArrivalsPiece({ models }: { models: readonly HomeModel[] }) {
  const router = useRouter();
  const box = React.useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const height = width && width < 640 ? 300 : 400;
  const [hot, setHot] = React.useState<string | null>(null);
  const plan = React.useMemo(() => {
    const list = models.filter((m) => Number.isFinite(Date.parse(m.date))).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    if (!width || list.length < 2) return null;
    const t0 = Date.parse(list[0].date) - 7 * DAY;
    const t1 = Date.parse(list.at(-1)!.date) + 7 * DAY;
    const s0 = Math.max(0, Math.min(...list.map((m) => m.score)) - 6);
    const s1 = Math.max(...list.map((m) => m.score)) + 6;
    const right = width < 640 ? 20 : 48;
    const x = (t: number) => 46 + ((t - t0) / (t1 - t0)) * (width - 46 - right);
    const y = (s: number) => height - 36 - ((s - s0) / (s1 - s0)) * (height - 60);
    const points = list.map((m) => ({ id: m.id, m, x: x(Date.parse(m.date)), y: y(m.score) }));
    const best = points.filter((p, i) => points.slice(0, i).every((q) => q.m.score < p.m.score));
    const months: { at: number; text: string }[] = [];
    const first = new Date(t0);
    for (let n = 1; ; n++) {
      const t = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + n, 1);
      if (t > t1) break;
      months.push({ at: x(t), text: when(t, "month") });
    }
    const every = Math.max(1, Math.ceil(months.length / (width / 84)));
    return {
      points,
      line: `${best.map((p, i) => (i ? `H${p.x.toFixed(1)}V${p.y.toFixed(1)}` : `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`)).join("")}H${(width - right + 8).toFixed(1)}`,
      names: placeLabels([...best].reverse().map((p) => ({ id: p.id, x: p.x, y: p.y, text: p.m.name })), points, { width, height, letter: 6.7, bottom: 30, start: 40, side: "end" }),
      months: months.filter((_, i) => i % every === 0),
      scores: [20, 40, 60, 80].filter((s) => s > s0 && s < s1).map((s) => ({ at: y(s), text: String(s) })),
    };
  }, [models, width, height]);

  return (
    <Plot
      marks={plan?.points ?? []}
      boxRef={box}
      width={width}
      height={height}
      hot={hot}
      onHot={setHot}
      onPick={(id) => navigateTo(modelHref(id), router.push)}
      label={`Score of ${models.length} rated models by the day they came out. The arrow keys go from one to the next, Enter opens it.`}
      describe={({ m }) => ({ title: m.name, note: `Score ${m.score}, ${when(Date.parse(m.date), "day")}` })}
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
            <circle key={p.id} cx={p.x} cy={p.y} r={p.id === hot ? 7.5 : 5} strokeWidth={2} className={p.m.open ? "fill-accent stroke-surface" : "fill-soft stroke-surface"} />
          ))}
          <Names names={plan.names} />
        </svg>
      )}
    </Plot>
  );
}
