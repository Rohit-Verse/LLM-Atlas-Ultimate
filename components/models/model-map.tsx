"use client";

/**
 * Every rated model by price and by score, drawn as terrain: where many stand
 * close together the ground rises. The line joins the best one for each price.
 */

import * as React from "react";
import { useTheme } from "next-themes";
import { BestLine, Names, Plot, type Mark } from "@/components/charts/plot";
import { groundOf, trace } from "@/lib/charts/contours";
import { placeLabels } from "@/lib/charts/labels";
import { blendedPrice, modelScore, type CatalogModel } from "@/lib/catalog";
import { useWidth } from "@/lib/hooks/use-width";
import { bestForPrice, onMap } from "@/lib/models/view";
import { cn, formatUSD } from "@/lib/utils";

const CELL = 8;
const LEVELS = 8;
const EDGE = { left: 44, right: 18, top: 16, bottom: 34 };
const PRICE_MARKS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
const SCORE_MARKS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

type Point = Mark & { model: CatalogModel };

/** Model names in the size used on the map. Measured on Inter, not exact, and on the safe side. */
const LETTER = 6.1;

export function ModelMap({
  models,
  shown,
  selected = null,
  hot,
  onHot,
  onPick,
  isFree,
  height,
  names,
}: {
  /** All that are drawn. What is not rated or has no price is left out. */
  models: readonly CatalogModel[];
  /** The ones that fit what was asked; the rest fade. All of them when left out. */
  shown?: ReadonlySet<string>;
  selected?: string | null;
  hot: string | null;
  onHot: (id: string | null) => void;
  onPick: (id: string) => void;
  isFree: (m: CatalogModel) => boolean;
  height: number;
  /** The most names there may be. As many as fit when left out. */
  names?: number;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const width = useWidth(box);
  const { resolvedTheme } = useTheme();
  const list = React.useMemo(() => onMap(models).sort((a, b) => blendedPrice(a) - blendedPrice(b) || modelScore(a)! - modelScore(b)!), [models]);
  const best = React.useMemo(() => bestForPrice(list), [list]);

  const plan = React.useMemo(() => {
    if (!width || !list.length) return null;
    const prices = list.map(blendedPrice);
    const scores = list.map((m) => modelScore(m)!);
    const [p0, p1] = [Math.log10(Math.min(...prices) * 0.78), Math.log10(Math.max(...prices) * 1.35)];
    const [s0, s1] = [Math.min(...scores) - 5, Math.max(...scores) + 6];
    const x = (p: number) => EDGE.left + ((Math.log10(p) - p0) / (p1 - p0)) * (width - EDGE.left - EDGE.right);
    const y = (s: number) => height - EDGE.bottom - ((s - s0) / (s1 - s0)) * (height - EDGE.top - EDGE.bottom);
    const points: Point[] = list.map((model) => ({ id: model.id, model, x: x(blendedPrice(model)), y: y(modelScore(model)!) }));
    const priceMarks = PRICE_MARKS.filter((p) => Math.log10(p) > p0 && Math.log10(p) < p1).filter((_, i) => width > 520 || i % 2 === 0);
    return {
      points,
      line: best.map((m, i) => `${i ? "L" : "M"}${x(blendedPrice(m)).toFixed(1)} ${y(modelScore(m)!).toFixed(1)}`).join(""),
      priceMarks: priceMarks.map((p) => ({ at: x(p), text: p < 1 ? `$${p.toFixed(2)}` : `$${p}` })),
      scoreMarks: SCORE_MARKS.filter((s) => s > s0 + 2 && s < s1 - 1).map((s) => ({ at: y(s), text: String(s) })),
    };
  }, [width, height, list, best]);

  const visible = React.useMemo(() => plan?.points.filter((p) => !shown || shown.has(p.id)) ?? [], [plan, shown]);
  const labels = React.useMemo(() => {
    if (!plan) return [];
    const rank = new Map(best.map((m, i) => [m.id, i + 1]));
    // The chosen one first, then the line from its top end down, then the strongest.
    const order = [...visible].sort(
      (a, b) => Number(b.id === selected) - Number(a.id === selected) || (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0) || modelScore(b.model)! - modelScore(a.model)!,
    );
    return placeLabels(
      order.map((p) => ({ id: p.id, x: p.x, y: p.y, text: p.model.name })),
      plan.points,
      { width, height, max: names ?? Math.round(width / 44), letter: LETTER, bottom: 26, start: 34 },
    );
  }, [plan, visible, best, selected, names, width, height]);

  React.useEffect(() => {
    const c = canvas.current;
    const ink = c?.getContext("2d");
    if (!c || !ink || !plan) return;
    const css = getComputedStyle(c);
    const colour = (name: string) => css.getPropertyValue(name).trim().split(/[\s,]+/).map(Number);
    const dark = document.documentElement.classList.contains("dark");
    const ground = groundOf(plan.points.map((p) => ({ x: p.x, y: p.y, width: width * 0.062, height: height * 0.088 })), width, height, CELL);

    const tint = document.createElement("canvas");
    tint.width = ground.cols;
    tint.height = ground.rows;
    const wash = tint.getContext("2d")!;
    const pixels = wash.createImageData(ground.cols, ground.rows);
    const [r, g, b] = colour("--accent");
    ground.values.forEach((v, i) => pixels.data.set([r, g, b, (v / ground.max) ** 0.85 * (dark ? 46 : 40)], i * 4));
    wash.putImageData(pixels, 0, 0);

    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = height * dpr;
    ink.scale(dpr, dpr);
    ink.imageSmoothingQuality = "high";
    ink.drawImage(tint, -CELL / 2, -CELL / 2, ground.cols * CELL, ground.rows * CELL);
    ink.strokeStyle = `rgb(${colour("--muted-foreground").join(",")})`;
    for (let n = 1; n <= LEVELS; n++) {
      ink.beginPath();
      trace(ground, ground.max * (0.045 + (n / LEVELS) ** 1.35 * 0.86), (x1, y1, x2, y2) => {
        ink.moveTo(x1 * CELL, y1 * CELL);
        ink.lineTo(x2 * CELL, y2 * CELL);
      });
      ink.globalAlpha = dark ? 0.17 + n * 0.035 : 0.2 + n * 0.04;
      ink.stroke();
    }
  }, [plan, width, height, resolvedTheme]);

  const chosen = plan?.points.find((p) => p.id === selected);
  const top = list.length ? list.reduce((a, m) => (modelScore(m)! > modelScore(a)! ? m : a)) : null;

  return (
    <Plot
      marks={visible}
      boxRef={box}
      width={width}
      height={height}
      hot={hot}
      onHot={onHot}
      onPick={onPick}
      told={selected}
      label={`Map of ${list.length} rated models by price and score.${top ? ` The highest is ${top.name} at ${modelScore(top)}.` : ""} The arrow keys go from one model to the next, Enter opens it.`}
      describe={({ model: m }) => ({ title: m.name, note: `Score ${modelScore(m)}, ${formatUSD(blendedPrice(m))} per million tokens${isFree(m) ? ", free here" : ""}` })}
    >
      <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
      {plan && (
        <svg viewBox={`0 0 ${width} ${height}`} aria-hidden className="absolute inset-0 size-full">
          <g className="tnum fill-muted-foreground text-xs">
            {plan.priceMarks.map((m) => (
              <text key={m.text} x={m.at} y={height - 12} textAnchor="middle">
                {m.text}
              </text>
            ))}
            {plan.scoreMarks.map((m) => (
              <text key={m.text} x={14} y={m.at + 4}>
                {m.text}
              </text>
            ))}
          </g>
          {chosen && <path d={`M${chosen.x} ${chosen.y}V${height - 26}M${chosen.x} ${chosen.y}H34`} className="stroke-action" strokeDasharray="2 4" fill="none" />}
          <BestLine d={plan.line} />
          {plan.points.map((p) => {
            const open = p.model.license === "open";
            const on = p.id === selected;
            return (
              <g key={p.id} className={cn("transition-opacity duration-200", shown && !shown.has(p.id) && "opacity-10")}>
                {isFree(p.model) && <circle cx={p.x} cy={p.y} r={9.5} fill="none" strokeWidth={1.5} className={open ? "stroke-accent" : "stroke-soft"} />}
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={p.id === hot ? 7.5 : on ? 7 : 5}
                  strokeWidth={2}
                  className={cn("stroke-surface transition-[r] duration-150 ease-atlas", on ? "fill-action" : open ? "fill-accent" : "fill-soft")}
                />
              </g>
            );
          })}
          <Names names={labels} strong={selected} />
        </svg>
      )}
    </Plot>
  );
}
