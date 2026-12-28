"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { nearest } from "@/components/charts/plot";
import { MenuLink } from "@/components/nav/app-link";
import { groundOf, seeded, trace, type Field, type Hill } from "@/lib/charts/contours";
import { placeLabels, type Placed } from "@/lib/charts/labels";
import { modelHref } from "@/lib/catalog/links";
import { navigateTo } from "@/lib/nav/document-routes";
import type { HomeModel } from "@/lib/home/data";
import { cn, formatUSD } from "@/lib/utils";

const CELL = 11;
const LEVELS = 10;
/** Under this width the map stands over the words, not beside them. */
const NARROW = 1024;

type Point = { id: string; x: number; y: number; m: HomeModel };
interface Plan {
  w: number;
  h: number;
  ground: Field;
  points: Point[];
  names: Placed[];
}

/**
 * Every rated model by price and score as terrain, behind the words. The
 * ground rises a little under the pointer; the nearest model says what it is.
 */
export function HeroMap({ models, named, words, children }: { models: readonly HomeModel[]; /** Whose names are always there, the most important first. */ named: readonly string[]; /** What the map must leave free. */ words: React.RefObject<HTMLElement | null>; children: React.ReactNode }) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const box = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const [plan, setPlan] = React.useState<Plan | null>(null);
  const [hot, setHot] = React.useState<string | null>(null);

  React.useEffect(() => {
    const el = box.current!;
    const lay = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w) return;
      const narrow = w < NARROW;
      const at = el.getBoundingClientRect();
      const own = words.current?.getBoundingClientRect();
      const top = own ? own.top - at.top : h;
      const right = own ? own.right - at.left : w * 0.42;
      const [x0, x1, y0, y1] = narrow ? [22, w - 28, 34, Math.max(140, top - 34)] : [right + 36, w - 60, 70, h - 76];
      const span = (of: (m: HomeModel) => number) => [Math.min(...models.map(of)), Math.max(...models.map(of))] as const;
      const [p0, p1] = span((m) => Math.log10(m.price));
      const [s0, s1] = span((m) => m.score);
      const points = models.map((m) => ({
        id: m.id,
        m,
        x: x0 + ((Math.log10(m.price) - p0) / (p1 - p0 || 1)) * (x1 - x0),
        y: y1 - ((m.score - s0) / (s1 - s0 || 1)) * (y1 - y0),
      }));
      // Some land besides the models, always the same, so that the whole width is a landscape.
      const next = seeded("atlas ground");
      const land = Array.from({ length: 9 }, (): Hill => {
        const size = 70 + next() * 120;
        return { x: next() * w, y: next() * h, width: size, height: size, rise: 0.5 + next() * 0.7 };
      });
      const byId = new Map(points.map((p) => [p.id, p]));
      const spots = named.flatMap((id) => byId.get(id) ?? []).map((p) => ({ id: p.id, x: p.x, y: p.y, text: p.m.name }));
      setPlan({
        w,
        h,
        points,
        ground: groundOf([...points.map((p) => ({ x: p.x, y: p.y, width: 54, height: 44 })), ...land], w, h, CELL),
        names: placeLabels(spots, points, { width: w, height: narrow ? y1 + 24 : h, max: narrow ? 5 : 9, letter: 6.9, start: narrow ? 4 : right + 12 }),
      });
    };
    lay();
    const seen = new ResizeObserver(lay);
    seen.observe(el);
    return () => seen.disconnect();
  }, [models, named, words]);

  /** Where the ground is lifted, and how far on the way there it is. Kept out of React: it changes with every frame. */
  const lift = React.useRef({ to: null as { x: number; y: number } | null, x: 0, y: 0, by: 0, frame: 0 });
  const draw = React.useCallback(() => {
    const l = lift.current;
    l.frame = 0;
    const c = canvas.current?.getContext("2d");
    if (!plan || !c || !canvas.current) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const { w, h, ground, points } = plan;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.current.width !== Math.round(w * dpr) || canvas.current.height !== Math.round(h * dpr)) {
      canvas.current.width = Math.round(w * dpr);
      canvas.current.height = Math.round(h * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    let field = ground;
    if (!calm && (l.to || l.by > 0.01)) {
      l.by += ((l.to ? 1.5 : 0) - l.by) * 0.14;
      if (l.to) {
        l.x += (l.to.x - l.x) * 0.18;
        l.y += (l.to.y - l.y) * 0.18;
      }
      const values = ground.values.slice();
      for (let j = Math.max(0, Math.floor((l.y - 200) / CELL)); j < Math.min(ground.rows, (l.y + 200) / CELL); j++)
        for (let i = Math.max(0, Math.floor((l.x - 240) / CELL)); i < Math.min(ground.cols, (l.x + 240) / CELL); i++)
          values[j * ground.cols + i] += l.by * Math.exp(-(((i * CELL - l.x) / 80) ** 2 + ((j * CELL - l.y) / 64) ** 2) / 2);
      field = { ...ground, values };
    }

    const root = getComputedStyle(document.documentElement);
    const colour = (name: string) => `rgb(${root.getPropertyValue(name).trim().split(/\s+/).join(",")})`;
    const dark = resolvedTheme !== "light";
    c.lineWidth = 1;
    c.strokeStyle = colour("--muted-foreground");
    for (let n = 1; n <= LEVELS; n++) {
      c.globalAlpha = (dark ? 0.12 : 0.16) + n * 0.03;
      c.beginPath();
      trace(field, ground.max * (0.05 + n * 0.082), (x1, y1, x2, y2) => {
        c.moveTo(x1 * CELL, y1 * CELL);
        c.lineTo(x2 * CELL, y2 * CELL);
      });
      c.stroke();
    }
    c.globalAlpha = 1;
    const [open, closed, ground0] = [colour("--accent"), colour("--soft-foreground"), colour("--background")];
    for (const p of points) {
      c.beginPath();
      c.arc(p.x, p.y, 4, 0, 7);
      c.fillStyle = p.m.open ? open : closed;
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = ground0;
      c.stroke();
    }
    const still = l.to ? Math.hypot(l.to.x - l.x, l.to.y - l.y) < 0.6 && l.by > 1.48 : l.by < 0.01;
    if (!calm && !still) l.frame = requestAnimationFrame(draw);
  }, [plan, resolvedTheme]);

  React.useEffect(() => {
    draw();
    const l = lift.current;
    return () => cancelAnimationFrame(l.frame);
  }, [draw]);

  const over = (e: React.PointerEvent) => {
    const l = lift.current;
    const own = (e.target as HTMLElement).closest("[data-words], a, button");
    if (own || e.pointerType === "touch") {
      l.to = null;
      setHot(null);
    } else {
      const r = e.currentTarget.getBoundingClientRect();
      const to = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (!l.to && l.by < 0.05) Object.assign(l, to);
      l.to = to;
      setHot(plan ? (nearest(plan.points, to.x, to.y, 30)?.id ?? null) : null);
    }
    if (!l.frame) l.frame = requestAnimationFrame(draw);
  };
  const leave = () => {
    lift.current.to = null;
    setHot(null);
    if (!lift.current.frame) lift.current.frame = requestAnimationFrame(draw);
  };
  const at = plan?.points.find((p) => p.id === hot);

  return (
    <div
      ref={box}
      onPointerMove={over}
      onPointerLeave={leave}
      onClick={(e) => at && !(e.target as HTMLElement).closest("[data-words], a, button") && navigateTo(modelHref(at.id), router.push)}
      className={cn("relative overflow-hidden", at && "cursor-pointer")}
    >
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 size-full max-lg:[mask-image:linear-gradient(#000_38%,rgb(0_0_0/.14)_56%)] lg:[mask-image:linear-gradient(to_right,rgb(0_0_0/.16)_0%,rgb(0_0_0/.3)_40%,#000_54%)]" />
      {plan?.names.map((n) => (
        <MenuLink
          key={n.id}
          href={modelHref(n.id)}
          style={{ left: n.x, top: n.y, transform: `translate(${n.anchor === "start" ? "0" : n.anchor === "end" ? "-100%" : "-50%"}, -78%)` }}
          className="absolute z-[1] whitespace-nowrap rounded text-[0.8125rem] leading-4 text-soft [text-shadow:0_0_3px_rgb(var(--background)),0_0_6px_rgb(var(--background))] hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {n.text}
        </MenuLink>
      ))}
      {at && plan && (
        <>
          <span aria-hidden className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-action" style={{ left: at.x, top: at.y }} />
          <div aria-hidden className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-medium text-background" style={{ left: Math.max(100, Math.min(plan.w - 100, at.x)), top: at.y > 74 ? at.y - 58 : at.y + 16 }}>
            {at.m.name}
            <span className="block font-normal opacity-75">
              Score {at.m.score}, {formatUSD(at.m.price)} per million tokens
            </span>
          </div>
        </>
      )}
      {children}
    </div>
  );
}
