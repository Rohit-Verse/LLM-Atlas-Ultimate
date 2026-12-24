"use client";

import * as React from "react";
import type { Placed } from "@/lib/charts/labels";
import { cn } from "@/lib/utils";

export interface Mark {
  id: string;
  x: number;
  y: number;
}

/** The mark nearest to the pointer, if one is near enough to be meant. */
export function nearest<T extends Mark>(marks: readonly T[], x: number, y: number, reach = 26): T | null {
  let best: T | null = null;
  let distance = reach;
  for (const m of marks) {
    const d = Math.hypot(m.x - x, m.y - y);
    if (d < distance) {
      distance = d;
      best = m;
    }
  }
  return best;
}

/**
 * A field of marks one can point at. The pointer finds the nearest one, the
 * arrow keys go through them in the order given, Enter picks. What the marked
 * one is stands beside it, and is read out.
 */
export function Plot<T extends Mark>({
  marks,
  label,
  height,
  boxRef,
  hot,
  onHot,
  onPick,
  describe,
  told,
  children,
  width,
}: {
  /** In the order the arrow keys go. Only the ones that can be picked. */
  marks: readonly T[];
  label: string;
  height: number;
  boxRef: React.RefObject<HTMLDivElement>;
  width: number;
  hot: string | null;
  onHot: (id: string | null) => void;
  onPick: (id: string) => void;
  describe: (mark: T) => { title: string; note: string };
  /** One that is described elsewhere on the page, and needs no note. */
  told?: string | null;
  children: React.ReactNode;
}) {
  const note = React.useRef<HTMLDivElement>(null);
  const [noteSize, setNoteSize] = React.useState({ w: 0, h: 0 });
  const at = marks.find((m) => m.id === hot) ?? null;
  const said = at && describe(at);

  React.useLayoutEffect(() => {
    if (note.current) setNoteSize({ w: note.current.offsetWidth, h: note.current.offsetHeight });
  }, [said?.title, said?.note]);

  const find = (e: React.PointerEvent | React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return nearest(marks, e.clientX - box.left, e.clientY - box.top);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || !marks.length) return;
    const now = marks.findIndex((m) => m.id === hot);
    const to = { ArrowRight: now + 1, ArrowUp: now + 1, ArrowLeft: now < 0 ? marks.length - 1 : now - 1, ArrowDown: now < 0 ? marks.length - 1 : now - 1, Home: 0, End: marks.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      onHot(marks[Math.max(0, Math.min(marks.length - 1, to))].id);
    } else if ((e.key === "Enter" || e.key === " ") && at) {
      e.preventDefault();
      onPick(at.id);
    } else if (e.key === "Escape" && at) onHot(null);
  };

  return (
    <div className="relative">
      <div
        ref={boxRef}
        role="group"
        tabIndex={0}
        aria-label={label}
        onPointerMove={(e) => onHot(find(e)?.id ?? null)}
        onPointerLeave={() => onHot(null)}
        onBlur={() => onHot(null)}
        onClick={(e) => {
          const m = find(e);
          if (m) onPick(m.id);
        }}
        onKeyDown={onKey}
        className={cn(
          "relative overflow-hidden rounded-2xl border border-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
          at && "cursor-pointer",
        )}
        style={{ height }}
      >
        {children}
        {at && said && at.id !== told && (
          <div
            ref={note}
            aria-hidden
            className="pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background"
            style={{
              left: Math.max(6, Math.min(width - noteSize.w - 6, at.x - noteSize.w / 2)),
              top: at.y > noteSize.h + 20 ? at.y - noteSize.h - 13 : at.y + 15,
            }}
          >
            {said.title}
            <span className="block font-normal opacity-75">{said.note}</span>
          </div>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {said && `${said.title}. ${said.note}`}
      </p>
    </div>
  );
}

/** Names on a chart, with the ground cleared around the letters. */
export function Names({ names, strong }: { names: readonly Placed[]; strong?: string | null }) {
  return (
    <g className="text-[0.71875rem]" style={{ paintOrder: "stroke", stroke: "rgb(var(--surface))", strokeWidth: 3, strokeOpacity: 0.75 }}>
      {names.map((n) => (
        <text key={n.id} x={n.x} y={n.y} textAnchor={n.anchor} className={n.id === strong ? "fill-foreground font-semibold" : "fill-soft"}>
          {n.text}
        </text>
      ))}
    </g>
  );
}

/** The line of the best: drawn once, from its start, when the chart appears. */
export function BestLine({ d }: { d: string }) {
  const path = React.useRef<SVGPathElement>(null);
  const drawn = React.useRef(false);
  React.useEffect(() => {
    const p = path.current;
    if (!p || !d || drawn.current) return;
    drawn.current = true;
    if (document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof p.getTotalLength !== "function") return;
    const n = p.getTotalLength();
    p.animate?.([{ strokeDasharray: n, strokeDashoffset: n }, { strokeDasharray: n, strokeDashoffset: 0 }], { duration: 900, easing: "cubic-bezier(.5,0,.2,1)" });
  }, [d]);
  return <path ref={path} d={d} fill="none" className="stroke-foreground" strokeWidth={1.6} strokeLinejoin="round" opacity={0.62} />;
}
