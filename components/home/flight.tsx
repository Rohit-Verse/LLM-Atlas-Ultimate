"use client";

import * as React from "react";
import { BookOpen, CodeXml, FileSpreadsheet, GitCompareArrows, GraduationCap, Hand, Map as MapIcon, Newspaper, Quote, Target, Users, Workflow, type LucideIcon } from "lucide-react";
import { DOT, drawPath, PEAK_NAME, PLACE, put, sheet, STOP_NAME } from "@/components/home/places";
import { MenuLink } from "@/components/nav/app-link";
import { Scenery } from "@/components/relief/scenery";
import { Button } from "@/components/ui/button";
import { bare, trail } from "@/lib/home/lands";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { canDraw } from "@/lib/relief/able";
import type { Scenery as Land, Shot } from "@/lib/relief/scenery";
import { cn } from "@/lib/utils";

type Stop = [icon: LucideIcon, title: string, text: string];
interface Summit {
  title: string;
  text: string;
  href: string;
  action: string;
  x: number;
  z: number;
  h: number;
  w: number;
  stops: Stop[];
}

const summits = (rated: number, lessons: number, parts: number, priced: boolean): Summit[] => [
  {
    title: "Learn",
    text: "Understand AI by moving it, not by memorising it.",
    href: "/learn",
    action: "Open the course",
    ...{ x: -1.02, z: 0.2, h: 0.5, w: 0.25 },
    stops: [
      [BookOpen, `${lessons} lessons, from first word to final project`, `${parts} parts, from what a token is to running AI for real customers.`],
      [Hand, "Drawings that answer to your hand", "Turn up the temperature, stretch the memory, and watch the model change its mind."],
      [Target, "Practice that tells you why", "Write a prompt or a design, and get a mark with reasons for every point."],
      [GraduationCap, "A certificate others can check", `Finish the course and share proof of it.${priced ? " From Starter on." : ""}`],
    ],
  },
  {
    title: "Research",
    text: "Find the right model, and the facts behind it.",
    href: "/compare",
    action: "Compare answers",
    ...{ x: 0.02, z: -0.22, h: 0.68, w: 0.28 },
    stops: [
      [MapIcon, rated > 4 ? `${rated} rated models on one map` : "Every model on one map", "Score, price and size of each, looked up again every day."],
      [GitCompareArrows, "One question, up to six answers", "See them side by side, then have the best parts put together."],
      [Newspaper, "The news from its source", "Stories from the makers themselves, checked and sorted through the day."],
      [Quote, "Deep research with cited reports", `Atlas plans, reads and writes, and every claim leads to its source.${priced ? " On Pro." : ""}`],
    ],
  },
  {
    title: "Develop",
    text: "Describe it. Code builds it, opens it and tries it.",
    href: "/code",
    action: "Build in Code",
    ...{ x: 1.02, z: 0.16, h: 0.58, w: 0.25 },
    stops: [
      [CodeXml, "From a sentence to a working app", "Browser, terminal and changes sit beside the conversation."],
      [FileSpreadsheet, "Finished files, not drafts", "Excel, Word, PDF and PowerPoint, opened again and checked before you get them."],
      [Workflow, "Steps that run on their own", "Join models and tools into a flow, and run it whenever you need it."],
      [Users, "A list of tasks, and helpers to share it", `Code works through the list while helpers do parts side by side.${priced ? " On Pro." : ""}`],
    ],
  },
];

/** Where the stops are on the way up, and how much of the scroll each summit has. */
const STOPS = [0.2, 0.47, 0.73, 0.985];
const FROM = [0, 0.18, 0.48, 0.76, 1];
/** Where the scroll goes for a summit, so that its first stops are on screen. */
const LAND_AT = [0.24, 0.54, 0.82];
const NARROW = 900;

const FAR: Shot = { a: -0.1, e: 0.33, d: 2.72, x: 0.08, y: 0.16, z: 0, sx: 0.04, sy: -0.4, haze: 1.5 };
const FAR_NARROW: Shot = { a: -1.08, e: 0.46, d: 4.7, x: 0, y: 0.18, z: 0, sx: 0, sy: -0.2, haze: 2.3 };

/**
 * What Atlas is for, as a flight over three mountains: the page stays while one
 * scrolls, and the camera goes from one to the next. Where there is no landscape
 * or no room for one, the same words stand under each other.
 */
export function Flight({ rated, lessons, parts, priced, heading, lead }: { rated: number; lessons: number; parts: number; priced: boolean; /** The classes of the page's own headings. */ heading: string; lead: string }) {
  const tops = React.useMemo(() => summits(rated, lessons, parts, priced), [rated, lessons, parts, priced]);
  const peaks = React.useMemo(() => [...tops.map((t) => bare(t.x, t.z, t.h, t.w)), bare(-0.5, -0.62, 0.26, 0.2), bare(0.62, -0.66, 0.3, 0.2), bare(-1.35, -0.55, 0.2, 0.16), bare(1.42, -0.42, 0.22, 0.16)], [tops]);
  const paths = React.useMemo(() => tops.map((t) => trail(t)), [tops]);

  const root = React.useRef<HTMLElement>(null);
  const panels = React.useRef<(HTMLDivElement | null)[]>([]);
  const ink = React.useRef<HTMLCanvasElement>(null);
  const land = React.useRef<Land | null>(null);
  const names = React.useRef<(HTMLButtonElement | null)[]>([]);
  const dots = React.useRef<(HTMLButtonElement | null)[][]>([[], [], []]);
  const grown = React.useRef([0, 0, 0]);

  const [works, setWorks] = React.useState(true);
  const low = useMediaQuery("(max-height: 559px)");
  const flat = !works || low;
  /** 0 is the view of all three. */
  const [stage, setStage] = React.useState(0);
  const [open, setOpen] = React.useState([0, 0, 0]);
  const at = React.useRef({ stage, open });
  at.current = { stage, open };

  React.useEffect(() => setWorks(canDraw()), []);

  const shotOf = (n: number): Shot => {
    const narrow = window.innerWidth < NARROW;
    if (!n) return narrow ? FAR_NARROW : FAR;
    const t = tops[n - 1];
    return { a: [-0.12, 0.1, 0.16][n - 1], e: 0.36, d: narrow ? 2.15 : 1.5, x: t.x, y: t.h * (narrow ? 0.42 : 0.46), z: t.z, sx: narrow ? 0 : 0.36, sy: narrow ? [0.3, 0.12, 0.2][n - 1] : 0.02, haze: 1 };
  };

  // Where the page stands decides the summit and how far up its path one is.
  React.useEffect(() => {
    if (flat) return;
    let told = -1;
    const look = () => {
      const el = root.current!;
      const r = el.getBoundingClientRect();
      const room = r.height - window.innerHeight;
      if (r.top > window.innerHeight || r.bottom < 0 || room <= 0) return;
      const p = Math.min(1, Math.max(0, -r.top / room));
      const n = p < FROM[1] ? 0 : p < FROM[2] ? 1 : p < FROM[3] ? 2 : 3;
      setStage(n);
      const stop = Math.min(3, Math.floor(((p - FROM[n]) / (FROM[n + 1] - FROM[n]) / 0.92) * 4));
      // Only when it changes: one that was pressed stays open until the scroll reaches another.
      if (n && told !== n * 10 + stop) setOpen((o) => o.map((k, i) => (i === n - 1 ? stop : k)));
      told = n * 10 + stop;
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      window.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, [flat]);

  React.useEffect(() => land.current?.wake(), [stage, open]);

  const fly = (i: number) => {
    const el = root.current!;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top + (el.offsetHeight - window.innerHeight) * LAND_AT[i], behavior: calm ? "auto" : "smooth" });
  };
  const choose = (i: number, k: number) => setOpen((o) => o.map((was, n) => (n === i ? k : was)));

  const onFrame = (l: Land, step: number) => {
    const { stage, open } = at.current;
    l.to(shotOf(stage));
    const narrow = window.innerWidth < NARROW;
    const g = sheet(ink.current, l);
    let growing = false;
    tops.forEach((t, i) => {
      const here = stage === i + 1;
      const to = here ? 1 : stage ? grown.current[i] : 0;
      const off = to - grown.current[i];
      if (Math.abs(off) > 0.004) growing = true;
      grown.current[i] += off * (l.calm ? 1 : 1 - Math.exp(-step / 360));
      const far = grown.current[i];
      if (g && far > 0.01 && (here || !narrow)) drawPath(g, l, paths[i], far, here ? 0.95 : 0.35);
      put(names.current[i], l.at(t.x, l.height(t.x, t.z) + 0.02, t.z), stage === 0 && l.rise > 0.8);
      // On a phone the words lie under the mountain, and no point may lie on them.
      const floor = here && narrow ? (panels.current[i + 1]?.offsetTop ?? 0) - 18 : Infinity;
      STOPS.forEach((s, k) => {
        const [x, z] = paths[i](s);
        const p = l.at(x, l.height(x, z) + 0.01, z);
        put(dots.current[i][k], p, here && p.y < floor && far > s - 0.12, open[i] === k);
      });
    });
    return growing;
  };

  const panel = (n: number) =>
    flat
      ? { className: cn(n ? "pointer-events-auto" : "lg:col-span-3") }
      : {
          "data-on": stage === n ? "" : undefined,
          inert: stage !== n,
          className: cn(
            "pointer-events-none invisible col-start-1 row-start-1 translate-y-6 opacity-0 transition-[opacity,transform,visibility] duration-300 ease-atlas data-[on]:pointer-events-auto data-[on]:visible data-[on]:translate-y-0 data-[on]:opacity-100 data-[on]:delay-100",
            n ? "w-full max-w-[29rem]" : "w-[min(52rem,calc(100vw-2rem))] self-start pt-6 min-[900px]:pt-10",
          ),
        };

  return (
    <section ref={root} data-flight aria-label="What Atlas is for" className={cn("relative", !flat && "h-[460svh]")}>
      <noscript>
        <style>{"[data-flight]{height:auto!important}[data-flight]>div{position:static!important;height:auto!important;overflow:visible!important}[data-panels]{position:static!important;padding:4rem 1rem!important}[data-panels]>div{grid-row:auto!important;opacity:1!important;visibility:visible!important;transform:none!important}[data-panels] button span{grid-template-rows:1fr!important}[data-skip]{display:none!important}"}</style>
      </noscript>
      <div className={cn(flat ? "mx-auto max-w-[88rem] px-4 py-14 sm:px-8 md:py-20 lg:px-16" : "sticky top-0 -mt-[4.5rem] h-svh overflow-hidden")}>
        {!flat && (
          <>
            <Scenery peaks={peaks} shot={() => shotOf(at.current.stage)} land={land} onFrame={onFrame} onWorks={setWorks} />
            <canvas ref={ink} aria-hidden className="pointer-events-none absolute inset-0 size-full text-foreground" />
            <div aria-hidden className={cn("pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent from-30% via-background/75 via-50% to-background to-65% transition-opacity duration-500 min-[900px]:bg-gradient-to-r min-[900px]:from-background/85 min-[900px]:from-0% min-[900px]:via-background/40 min-[900px]:via-35% min-[900px]:to-transparent min-[900px]:to-55%", !stage && "opacity-0")} />
            <div aria-hidden>
              {tops.map((t, i) => (
                <React.Fragment key={t.title}>
                  <button ref={(e) => void (names.current[i] = e)} type="button" tabIndex={-1} onClick={() => fly(i)} className={PLACE}>
                    <i className={DOT} />
                    <span className={PEAK_NAME}>{t.title}</span>
                  </button>
                  {t.stops.map(([, title], k) => (
                    <button key={title} ref={(e) => void (dots.current[i][k] = e)} type="button" tabIndex={-1} onClick={() => choose(i, k)} className={PLACE}>
                      <i className={DOT} />
                      {/* On a phone the buttons lie right above the summit. */}
                      <span className={cn(STOP_NAME, k === 3 && "max-[899px]:bottom-auto max-[899px]:top-3.5")}>{title}</span>
                    </button>
                  ))}
                </React.Fragment>
              ))}
            </div>
          </>
        )}

        <div data-panels className={cn(flat ? "grid gap-x-10 gap-y-12 lg:grid-cols-3" : "pointer-events-none absolute inset-y-0 left-1/2 z-[4] grid w-full max-w-[96rem] -translate-x-1/2 items-end px-4 pb-5 pt-20 sm:px-8 min-[900px]:items-center min-[900px]:pb-12 lg:px-16")}>
          <div ref={(e) => void (panels.current[0] = e)} {...panel(0)}>
            <h2 className={heading}>Learn, research and build with AI in one place</h2>
            <p className={lead}>Every feature is a stop on the way up.</p>
          </div>
          {tops.map((t, i) => (
            <div key={t.title} ref={(e) => void (panels.current[i + 1] = e)} {...panel(i + 1)}>
              <h3 className="font-display text-headline min-[900px]:text-display-sm">{t.title}</h3>
              <p className="mt-1.5 text-pretty text-soft min-[900px]:mt-3 min-[900px]:text-lg">{t.text}</p>
              <ul className="mt-3 grid gap-0.5 min-[900px]:mt-6">
                {t.stops.map(([Icon, title, text], k) => {
                  const on = flat || open[i] === k;
                  const inside = (
                    <>
                      <Icon className="mt-0.5 size-5 text-soft" aria-hidden />
                      <span className="font-medium">{title}</span>
                      <span className={cn("col-start-2 grid text-sm leading-relaxed text-soft transition-[grid-template-rows] duration-300 ease-atlas", on ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                        <span className="min-h-0 overflow-hidden">{text}</span>
                      </span>
                    </>
                  );
                  const row = "grid w-full grid-cols-[1.25rem_1fr] gap-x-3.5 text-left";
                  return (
                    <li key={title}>
                      {flat ? (
                        <div className={cn(row, "py-2")}>{inside}</div>
                      ) : (
                        <button type="button" aria-expanded={on} onClick={() => choose(i, k)} className={cn(row, "rounded-xl px-3.5 py-2.5 text-soft transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 min-[900px]:py-3 min-[900px]:text-[1.0625rem]", on ? "bg-surface text-foreground" : "hover:bg-surface-2/60")}>
                          {inside}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Button asChild size="lg" className="mt-4 max-[899px]:h-11 max-[899px]:w-full min-[900px]:mt-6">
                <MenuLink href={t.href}>{t.action}</MenuLink>
              </Button>
            </div>
          ))}
        </div>

        {!flat && (
          <div data-skip role="group" aria-label="Fly to" className={cn("absolute z-[4] flex gap-1 rounded-full bg-surface p-1 max-[899px]:left-1/2 max-[899px]:top-[5.25rem] max-[899px]:-translate-x-1/2 min-[900px]:bottom-8 min-[900px]:right-8 lg:right-16", !stage && "max-[899px]:hidden")}>
            {tops.map((t, i) => (
              <button key={t.title} type="button" aria-pressed={stage === i + 1} onClick={() => fly(i)} className={cn("h-10 rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60", stage === i + 1 ? "bg-foreground text-background" : "text-soft hover:bg-surface-2 hover:text-foreground")}>
                {t.title}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
