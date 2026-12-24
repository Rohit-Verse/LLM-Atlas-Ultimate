"use client";

import * as React from "react";
import { Check, CircleCheck, Globe, Map as MapIcon, MessageSquare, Minus, Pencil, SquareTerminal, X } from "lucide-react";
import { canJoin, layout, STEP_H, type Flow, type FlowStep } from "@/lib/flow/graph";
import type { Results, StepResult } from "@/lib/flow/run";
import { cn } from "@/lib/utils";

const iconOf = (s: FlowStep) =>
  s.kind === "question" ? MessageSquare : s.kind === "check" ? CircleCheck : s.can?.includes("web") ? Globe : s.can?.includes("atlas") ? MapIcon : s.can?.includes("python") ? SquareTerminal : Pencil;

const secs = (ms: number) => (ms < 950 ? "under 1 s" : `${Math.round(ms / 1000)} s`);

export function stateOf(r: StepResult | undefined, s: FlowStep): string {
  switch (r?.status) {
    case "running":
      return r.again ? "Doing it again" : s.kind === "check" ? "Checking" : "Working";
    case "waiting":
      return "Waiting";
    case "done":
      return s.kind === "question" ? "Given" : `${s.kind === "check" ? "Approved" : "Done"}${r.ms ? `, ${secs(r.ms)}` : ""}`;
    case "failed":
      return s.kind === "check" && r.text ? "Not approved" : "Failed";
    case "skipped":
      return "Not reached";
    case "stopped":
      return "Stopped";
    default:
      return s.kind === "question" ? "You" : s.kind === "check" ? "Checks" : "Ready";
  }
}

type Point = { x: number; y: number };

/** The steps and how they are joined. Drag a step to move it, and its dot to another step to join them. */
export function Canvas({
  flow,
  results,
  chosen,
  locked,
  onChoose,
  onMove,
  onJoin,
}: {
  flow: Flow;
  results: Results;
  chosen: string | null;
  locked: boolean;
  onChoose: (id: string) => void;
  onMove: (id: string, at: Point) => void;
  onJoin: (from: string, to: string) => void;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const plane = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = box.current!;
    const read = () => setWidth(el.clientWidth);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const l = React.useMemo(() => layout(flow, width || 1000), [flow, width]);
  /** Where the hand is: with a step, or with the loose end of a new line. */
  const [held, setHeld] = React.useState<{ id: string; at: Point } | null>(null);
  const [loose, setLoose] = React.useState<{ from: string; to: Point; over: string | null } | null>(null);
  const grip = React.useRef<{ id: string; dx: number; dy: number; x0: number; y0: number; moved: boolean } | null>(null);
  /** A click that ended a drag chooses nothing. */
  const dragged = React.useRef(false);

  const here = (e: React.PointerEvent): Point => {
    const r = plane.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const place = (id: string) => (held?.id === id ? held.at : l.at[id]);
  const line = (a: Point, b: Point) => {
    if (l.upright) {
      const d = Math.max(14, (b.y - a.y) / 2);
      return `M${a.x} ${a.y}C${a.x} ${a.y + d} ${b.x} ${b.y - d} ${b.x} ${b.y}`;
    }
    const d = Math.max(18, Math.abs(b.x - a.x) / 2);
    return `M${a.x} ${a.y}C${a.x + d} ${a.y} ${b.x - d} ${b.y} ${b.x} ${b.y}`;
  };
  const out = (id: string): Point => {
    const p = place(id);
    return l.upright ? { x: p.x + l.stepWidth / 2, y: p.y + STEP_H } : { x: p.x + l.stepWidth, y: p.y + STEP_H / 2 };
  };
  const into = (id: string): Point => {
    const p = place(id);
    return l.upright ? { x: p.x + l.stepWidth / 2, y: p.y } : { x: p.x, y: p.y + STEP_H / 2 };
  };

  return (
    <div
      ref={box}
      className="overflow-x-auto rounded-2xl border border-border bg-surface"
      style={{ backgroundImage: "radial-gradient(rgb(var(--border-strong)) 1px, transparent 1px)", backgroundSize: "22px 22px", backgroundAttachment: "local" }}
    >
      <div ref={plane} className="relative" style={{ width: l.width, height: l.height, opacity: width ? undefined : 0 }}>
        <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none">
          {flow.links.map(([a, b]) => {
            const live = results[b]?.status === "running";
            const passed = results[a]?.status === "done";
            return (
              <path
                key={`${a} ${b}`}
                d={line(out(a), into(b))}
                className={live ? "flow-edge-active stroke-action" : passed ? "stroke-muted-foreground" : "stroke-border-strong"}
                strokeWidth={live ? 2 : 1.5}
                strokeDasharray={live ? "6 6" : undefined}
              />
            );
          })}
          {loose && <path d={line(out(loose.from), loose.to)} className="stroke-action" strokeWidth={2} strokeDasharray="4 4" />}
        </svg>
        {flow.steps.map((s) => {
          const r = results[s.id];
          const p = place(s.id);
          const Icon = iconOf(s);
          const live = r?.status === "running";
          const target = loose && loose.over === s.id;
          return (
            <div key={s.id} data-step={s.id} className={cn("absolute", held?.id === s.id && "z-10")} style={{ left: p.x, top: p.y, width: l.stepWidth, height: STEP_H }}>
              <button
                type="button"
                aria-pressed={chosen === s.id}
                onClick={() => {
                  if (!dragged.current) onChoose(s.id);
                  dragged.current = false;
                }}
                onPointerDown={(e) => {
                  dragged.current = false;
                  if (locked || l.upright || e.button !== 0) return;
                  const h = here(e);
                  grip.current = { id: s.id, dx: h.x - p.x, dy: h.y - p.y, x0: h.x, y0: h.y, moved: false };
                }}
                onPointerMove={(e) => {
                  const g = grip.current;
                  if (!g || g.id !== s.id) return;
                  const h = here(e);
                  if (!g.moved && Math.hypot(h.x - g.x0, h.y - g.y0) < 5) return;
                  if (!g.moved) e.currentTarget.setPointerCapture(e.pointerId);
                  g.moved = true;
                  setHeld({ id: s.id, at: { x: Math.max(0, h.x - g.dx), y: Math.max(0, h.y - g.dy) } });
                }}
                onPointerUp={() => {
                  if (grip.current?.moved && held) {
                    dragged.current = true;
                    onMove(s.id, held.at);
                  }
                  grip.current = null;
                  setHeld(null);
                }}
                onPointerCancel={() => {
                  grip.current = null;
                  setHeld(null);
                }}
                className={cn(
                  "flex size-full select-none items-center gap-2.5 rounded-xl border bg-background px-3 text-left transition-[border-color,box-shadow] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                  !l.upright && !locked && "touch-none",
                  live || target ? "border-action" : chosen === s.id ? "border-foreground" : "border-border-strong hover:border-muted-foreground",
                )}
              >
                <span aria-hidden className={cn("shrink-0 [&_svg]:size-4", r?.status === "done" && s.kind !== "question" ? "text-success" : r?.status === "failed" ? "text-danger" : live ? "text-action" : "text-muted-foreground")}>
                  {r?.status === "done" && s.kind !== "question" ? <Check /> : r?.status === "failed" ? <X /> : r?.status === "skipped" || r?.status === "stopped" ? <Minus /> : <Icon />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{s.title || "No name"}</span>
                  <span className={cn("block truncate text-xs text-muted-foreground", live && "atlas-live-text")}>{stateOf(r, s)}</span>
                </span>
              </button>
              {!l.upright && !locked && (
                <span
                  aria-hidden
                  title="Drag to another step to join them"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setLoose({ from: s.id, to: here(e), over: null });
                  }}
                  onPointerMove={(e) => {
                    if (!loose) return;
                    const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.closest("[data-step]"));
                    const id = el?.closest<HTMLElement>("[data-step]")?.dataset.step ?? null;
                    setLoose({ ...loose, to: here(e), over: id && canJoin(flow, s.id, id) ? id : null });
                  }}
                  onPointerUp={() => {
                    if (loose?.over) onJoin(loose.from, loose.over);
                    setLoose(null);
                  }}
                  onPointerCancel={() => setLoose(null)}
                  className="group absolute -right-3 top-1/2 grid size-6 -translate-y-1/2 cursor-crosshair touch-none place-items-center"
                >
                  <span className="size-2.5 rounded-full border-2 border-background bg-muted-foreground transition-transform group-hover:scale-150 group-hover:bg-action" />
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
