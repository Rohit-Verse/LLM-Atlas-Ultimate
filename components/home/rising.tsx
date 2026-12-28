"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Pause, Play } from "lucide-react";
import { DOT, PLACE, put, SMALL_NAME } from "@/components/home/places";
import { MenuLink } from "@/components/nav/app-link";
import { Scenery } from "@/components/relief/scenery";
import { Slider } from "@/components/ui/slider";
import { modelHref } from "@/lib/catalog/links";
import type { HomeModel } from "@/lib/home/data";
import { onDay, rangeOf, type Range } from "@/lib/home/lands";
import { canDraw } from "@/lib/relief/able";
import type { Scenery as Land, Shot } from "@/lib/relief/scenery";
import { DEEP } from "@/lib/relief/ground";

/** The same models as points on a sheet, where no land can be drawn. */
const ArrivalsPiece = dynamic(() => import("@/components/home/arrivals").then((m) => m.ArrivalsPiece), { ssr: false });

/** How long the whole story takes. */
const LONG = 15_000;
/** A summit is new for this part of it, and takes this long to rise. */
const NEW = 0.07;
const RISE = 0.05;
const share = (t: number) => {
  const s = Math.min(1, Math.max(0, t / RISE));
  return s * s * (3 - 2 * s);
};
const NARROW = 640;

type Box = [number, number, number, number];
const meet = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export function Rising({ models }: { models: readonly HomeModel[] }) {
  const range = React.useMemo(() => rangeOf(models), [models]);
  const [works, setWorks] = React.useState(true);
  React.useEffect(() => setWorks(canDraw()), []);
  return works && range ? (
    <Story range={range} onWorks={setWorks} />
  ) : (
    <div className="mx-auto max-w-[88rem] px-4 pb-14 sm:px-8 md:pb-20 lg:px-16">
      <ArrivalsPiece models={models} />
    </div>
  );
}

/** The camera stands low before the range and walks along it as the days go by. */
function shotAt(t: number): Shot {
  const narrow = window.innerWidth < NARROW;
  return narrow
    ? { a: -0.16, e: 0.3, d: 2.9, x: -0.85 + t * 1.45, y: 0.16, z: 0.1, sx: 0, sy: 0.05, haze: 1.7 }
    : { a: 0.3 - t * 0.5, e: 0.25, d: 2.15 + t * 0.35, x: -0.62 + t * 0.72, y: 0.2, z: 0.1, sx: 0, sy: -0.06, haze: 1.35 };
}

/** On its own, as the day above it changes many times a second and these do not. */
const Names = React.memo(function Names({ range, names, months }: { range: Range; names: React.MutableRefObject<(HTMLAnchorElement | null)[]>; months: React.MutableRefObject<(HTMLSpanElement | null)[]> }) {
  return (
    <>
      {range.months.map((m, i) => (
        <span key={m.at} ref={(e) => void (months.current[i] = e)} className="pointer-events-none absolute left-0 top-0 size-0 opacity-0 transition-opacity duration-500 data-[on]:opacity-100">
          <span className="absolute -translate-x-1/2 text-sm text-soft">{m.text}</span>
        </span>
      ))}
      {range.models.map((m, i) => (
        <MenuLink key={m.id} ref={(e) => void (names.current[i] = e)} href={modelHref(m.id)} tabIndex={-1} draggable={false} className={PLACE}>
          <i className={DOT} />
          <span className={SMALL_NAME}>{m.name}</span>
        </MenuLink>
      ))}
    </>
  );
});

function Story({ range, onWorks }: { range: Range; onWorks: (works: boolean) => void }) {
  const root = React.useRef<HTMLDivElement>(null);
  const land = React.useRef<Land | null>(null);
  const names = React.useRef<(HTMLAnchorElement | null)[]>([]);
  const months = React.useRef<(HTMLSpanElement | null)[]>([]);
  /** The exact time, 0 to 1; the state is the day it falls on. */
  const now = React.useRef(1);
  const [day, setDay] = React.useState(range.days);
  const [playing, setPlaying] = React.useState(false);
  const going = React.useRef(false);
  going.current = playing;
  const said = React.useMemo(() => onDay(range, day), [range, day]);

  const set = React.useCallback(
    (t: number) => {
      now.current = t;
      setDay(Math.round(t * range.days));
      land.current?.wake();
    },
    [range],
  );

  // Told once, from the first day, when somebody comes to it.
  React.useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    set(0);
    const seen = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        seen.disconnect();
        setPlaying(true);
      },
      { threshold: 0.45 },
    );
    seen.observe(root.current!);
    return () => seen.disconnect();
  }, [set]);

  React.useEffect(() => {
    if (playing) land.current?.wake();
  }, [playing]);

  const toggle = () => {
    if (!playing && now.current >= 1) set(0);
    setPlaying(!playing);
  };

  /** The newest first, then the best: they are the ones to be named. */
  const order = React.useRef(range.models.map((_, i) => i));

  /** How the land stands, and how long ago that was changed. */
  const stood = React.useRef<{ on: Land | null; t: number; since: number }>({ on: null, t: -1, since: 0 });

  const onFrame = (l: Land, step: number) => {
    let t = now.current;
    if (going.current) {
      t = Math.min(1, t + Math.min(50, step) / LONG);
      set(t);
      if (t >= 1) {
        going.current = false;
        setPlaying(false);
      }
    }
    l.to(shotAt(t));
    // The land is made again with every other picture: more often nobody sees, and a phone would feel it.
    const s = stood.current;
    s.since += step;
    let behind = false;
    if (s.on !== l || (s.t !== t && (s.since > 28 || !going.current))) {
      const near = (b: number) => [s.t, t].some((x) => x > b && x < b + RISE) || s.t <= b !== t <= b;
      if (s.on !== l || range.born.some(near)) l.raise(range.born.map((b) => share(t - b)));
      stood.current = { on: l, t, since: 0 };
    } else behind = s.t !== t;
    const taken: Box[] = [];
    const most = l.w < NARROW ? 4 : 9;
    const fresh = (i: number) => t - range.born[i] < NEW;
    order.current.sort((a, b) => Number(fresh(b)) - Number(fresh(a)) || range.models[b].score - range.models[a].score);
    for (const i of order.current) {
      const p = range.peaks[i];
      const el = names.current[i];
      const y = l.height(p.x, p.z) + 0.012;
      const at = l.at(p.x, y, p.z);
      const half = range.models[i].name.length * 3.6 + 12;
      const box: Box = [at.x - half, at.y - 42, at.x + half, at.y + 6];
      const can = taken.length < most && range.born[i] < t - RISE / 3 && box[0] > 6 && box[2] < l.w - 6 && at.y > 92 && at.y < l.h - 104 && !taken.some((o) => meet(o, box)) && !l.hidden(p.x, y, p.z);
      if (can) taken.push(box);
      put(el, at, can, can && going.current && fresh(i));
    }
    range.months.forEach((m, i) => {
      const at = l.at(m.x, 0, DEEP * 0.37);
      put(months.current[i], at, l.rise > 0.5 && at.x > 40 && at.x < l.w - 40 && at.y < l.h - 124 && t >= m.at - 0.02);
    });
    return going.current || behind;
  };

  return (
    <div ref={root} className="relative h-[min(80svh,46rem)] min-h-[32rem] overflow-hidden">
      <Scenery peaks={range.peaks} shot={() => shotAt(now.current)} land={land} onFrame={onFrame} onWorks={onWorks} />
      <div aria-hidden>
        <Names range={range} names={names} months={months} />
      </div>
      <div className="pointer-events-none absolute inset-0 mx-auto flex max-w-[96rem] flex-col justify-between px-4 pb-5 sm:px-8 lg:px-16">
        <div>
          <p className="max-w-[26ch] text-balance text-lg font-medium leading-snug tracking-[-0.01em] md:text-[1.375rem]">{said.text}</p>
          <p className="mt-1.5 text-soft">The ones in front cost less.</p>
        </div>
        <div className="pointer-events-auto grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 rounded-2xl bg-surface py-3 pl-3 pr-6 sm:grid-cols-[auto_10rem_1fr]">
          <button type="button" aria-label={playing ? "Pause" : "Play"} onClick={toggle} className="grid size-11 place-items-center rounded-full bg-surface-2 transition-colors hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95 [&_svg]:size-5">
            {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          </button>
          <span className="text-lg font-semibold tracking-[-0.01em]">{said.date}</span>
          <Slider
            className="h-11 max-sm:col-span-2 max-sm:h-8 max-sm:pl-3"
            aria-label="Day"
            aria-valuetext={`${said.date}. ${said.text}`}
            value={[day]}
            min={0}
            max={range.days}
            step={1}
            onValueChange={([d]) => {
              setPlaying(false);
              set(d / range.days);
            }}
          />
        </div>
      </div>
    </div>
  );
}
