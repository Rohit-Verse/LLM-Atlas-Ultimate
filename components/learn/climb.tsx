"use client";

import * as React from "react";
import { useWidth } from "@/lib/hooks/use-width";
import { climb, standing } from "@/lib/learn/climb";
import { cn } from "@/lib/utils";

export interface ClimbPart {
  id: string;
  title: string;
  done: number;
  total: number;
}

/** The course as a climb. Each part is a button; the line is as far as one has come. */
export function CourseClimb({ parts, value, onChange }: { parts: ClimbPart[]; value: string; onChange: (id: string) => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const ground = React.useId().replace(/:/g, "");
  const width = useWidth(box);
  const small = width < 600;
  const height = small ? 230 : 320;

  const { stops, y, path } = React.useMemo(() => climb(parts.length, width || 1100, height), [parts.length, width, height]);
  const at = standing(parts);
  const low = Math.floor(at);
  const me = stops[low].x + (at - low) * ((stops[low + 1]?.x ?? stops[low].x) - stops[low].x);
  const step = stops[1].x - stops[0].x;

  return (
    <div ref={box} role="group" aria-label="Parts of the course" className="relative overflow-hidden rounded-3xl bg-surface" style={{ height }}>
      {width > 0 && (
        <>
          <svg viewBox={`0 0 ${width} ${height}`} aria-hidden className="block size-full text-muted-foreground">
            {/* The same colours as the landscape: green at the shore, white at the top. */}
            <defs>
              <linearGradient id={ground} x1="0" x2="0" y1={height} y2={stops[stops.length - 1].y} gradientUnits="userSpaceOnUse">
                {[1, 2, 3, 4, 5].map((n, i) => (
                  <stop key={n} offset={i / 4} stopColor={`rgb(var(--elev-${n}))`} />
                ))}
              </linearGradient>
            </defs>
            <path d={`${path()}L${width} ${height}L0 ${height}Z`} fill={`url(#${ground})`} opacity={0.3} />
            {Array.from({ length: 9 }, (_, k) => (
              <path key={k} d={path(k + 1)} fill="none" stroke={`url(#${ground})`} opacity={0.7 - k * 0.055} />
            ))}
            <path d={path()} fill="none" stroke={`url(#${ground})`} strokeWidth={2} />
            <path d={path(0, 0, me)} fill="none" strokeWidth={4} strokeLinecap="round" className="stroke-foreground" />
          </svg>
          {parts.map((p, i) => {
            const on = p.id === value;
            const all = p.done === p.total;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                aria-label={`${p.title}, ${p.done} of ${p.total} done`}
                onClick={() => onChange(p.id)}
                className="group absolute inset-y-0 focus-visible:outline-none"
                style={{ left: stops[i].x - step / 2, width: step }}
              >
                <span
                  className={cn(
                    "absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-[width,height] group-focus-visible:ring-2 group-focus-visible:ring-ring/60",
                    on ? "size-[1.125rem] border-foreground" : cn("size-3.5 group-hover:size-4", p.done ? "border-foreground" : "border-soft"),
                    all ? "bg-foreground" : "bg-surface",
                  )}
                  style={{ top: stops[i].y }}
                />
              </button>
            );
          })}
          {parts.map((p, i) => {
            const on = p.id === value;
            if (small && !on) return null;
            return (
              <span
                key={p.id}
                aria-hidden
                className={cn("pointer-events-none absolute -translate-x-1/2 whitespace-nowrap text-xs", on ? "font-semibold" : "text-soft")}
                style={{ left: Math.max(44, Math.min(width - 48, stops[i].x)), top: stops[i].y - (small ? 48 : 32) }}
              >
                {p.title}
              </span>
            );
          })}
          <span aria-hidden className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-action ring-2 ring-surface" style={{ left: me, top: y(me) }} />
          <span aria-hidden className="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded bg-surface-2 px-1 text-xs" style={{ left: Math.max(46, Math.min(width - 46, me)), top: y(me) + 12 }}>
            You are here
          </span>
        </>
      )}
    </div>
  );
}
