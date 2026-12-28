"use client";

import * as React from "react";
import { Check, GraduationCap, KeyRound, Layers, ListChecks, MessagesSquare, Quote, RefreshCw, Save, Sparkles, Target, Users, Workflow, Zap, type LucideIcon } from "lucide-react";
import { AskBox } from "@/components/home/ask-box";
import { DOT, drawPath, PLACE, put, sheet, SMALL_NAME } from "@/components/home/places";
import { Rings } from "@/components/home/rings";
import { Roll } from "@/components/motion/roll";
import { MenuLink } from "@/components/nav/app-link";
import { PlanAction, PlanTerms, planNote } from "@/components/pricing/plans";
import { useLocalCurrency } from "@/components/pricing/use-local-currency";
import { Scenery } from "@/components/relief/scenery";
import { Segmented } from "@/components/ui/segmented";
import { displayMonthly, formatPrice, PLANS, type BillingInterval, type PlanId } from "@/lib/billing/plans";
import { bare, trail } from "@/lib/home/lands";
import { canDraw } from "@/lib/relief/able";
import type { Scenery as Land, Shot } from "@/lib/relief/scenery";
import type { V3 } from "@/lib/relief/surface";
import { cn } from "@/lib/utils";

const MOUNTAIN = bare(0, 0, 0.72, 0.42);
const PEAKS = [MOUNTAIN, bare(-0.95, -0.5, 0.34, 0.26), bare(0.95, -0.6, 0.3, 0.26), bare(-1.3, 0.35, 0.18, 0.2)];
const PATH = trail(MOUNTAIN, 2.6, 0.7);
/** Where the plans camp, and from where the sun shines on each. */
const CAMPS = [0.16, 0.44, 0.74, 0.985];
const SUNS: V3[] = [
  [-0.9, 0.24, 0.5],
  [-0.8, 0.4, 0.2],
  [-0.72, 0.62, -0.1],
  [-0.4, 0.95, 0.1],
];
/** Beside what a plan adds, in the order of `highlights`. */
const SIGNS: Record<PlanId, LucideIcon[]> = {
  free: [GraduationCap, MessagesSquare, KeyRound, Save],
  starter: [Check, Zap, RefreshCw, Target],
  pro: [Check, Sparkles, Quote, ListChecks, Users, Workflow],
  max: [Check, Layers, Target, Sparkles],
};
const NARROW = 900;

/**
 * The end of the home page: a mountain with a camp for each plan, and a message
 * box. Where no plans are sold only the box is there.
 */
export function Climb({ priced, checkout }: { priced: boolean; checkout: boolean }) {
  const [at, setAt] = React.useState(() => Math.max(0, PLANS.findIndex((p) => p.featured)));
  const [currency, setCurrency] = useLocalCurrency("USD");
  const [interval, setInterval] = React.useState<BillingInterval>("month");
  const [works, setWorks] = React.useState(true);
  React.useEffect(() => setWorks(canDraw()), []);
  const plan = PLANS[at];
  const price = displayMonthly(plan, currency, interval);

  const words = React.useRef<HTMLDivElement>(null);
  const ink = React.useRef<HTMLCanvasElement>(null);
  const land = React.useRef<Land | null>(null);
  const tags = React.useRef<(HTMLButtonElement | null)[]>([]);
  const grown = React.useRef(0);
  const now = React.useRef(at);
  now.current = priced ? at : CAMPS.length - 1;

  const shot = (): Shot => (window.innerWidth < NARROW ? { a: 0.1, e: 0.3, d: 2.9, x: 0, y: 0.3, z: 0, sx: 0, sy: 0.56, haze: 1 } : { a: 0.1 + now.current * 0.07, e: 0.26 + now.current * 0.05, d: 2.05 - now.current * 0.05, x: 0, y: 0.26 + now.current * 0.035, z: 0, sx: -0.42, sy: 0, haze: 1 });

  React.useEffect(() => {
    land.current?.sun(SUNS[now.current]);
    land.current?.wake();
  }, [at]);

  const onFrame = (l: Land, step: number) => {
    l.to(shot());
    const off = CAMPS[now.current] - grown.current;
    grown.current += off * (l.calm ? 1 : 1 - Math.exp(-step / 320));
    const g = sheet(ink.current, l);
    if (g) {
      if (priced) drawPath(g, l, PATH, 1, 0.28);
      drawPath(g, l, PATH, grown.current, 1);
    }
    const floor = window.innerWidth < NARROW ? (words.current?.offsetTop ?? 0) - 14 : Infinity;
    if (priced)
      CAMPS.forEach((s, i) => {
        const [x, z] = PATH(s);
        const p = l.at(x, l.height(x, z) + 0.012, z);
        put(tags.current[i], p, l.rise > 0.7 && p.y < floor, i === now.current);
      });
    return Math.abs(off) > 0.003;
  };

  return (
    <section id={priced ? "pricing" : undefined} className="relative isolate mt-16 grid scroll-mt-14 overflow-hidden min-[900px]:min-h-[min(100svh,58rem)] min-[900px]:items-center">
      {works ? (
        <>
          <Scenery peaks={PEAKS} shot={shot} sun={SUNS[now.current]} land={land} onFrame={onFrame} onWorks={setWorks} className="-z-10 max-[899px]:bottom-auto max-[899px]:h-[46rem]" />
          <canvas ref={ink} aria-hidden className="pointer-events-none absolute inset-0 -z-10 size-full text-foreground max-[899px]:bottom-auto max-[899px]:h-[46rem]" />
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-background via-transparent via-15% to-transparent max-[899px]:h-[46rem]" />
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-background to-transparent to-15% max-[899px]:h-[46rem] max-[899px]:from-45% max-[899px]:to-75%" />
          <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-l from-background/70 to-transparent to-55% max-[899px]:hidden" />
          {priced && (
            <div aria-hidden>
              {PLANS.map((p, i) => (
                <button key={p.id} ref={(e) => void (tags.current[i] = e)} type="button" tabIndex={-1} onClick={() => setAt(i)} className={PLACE}>
                  <i className={DOT} />
                  <span className={SMALL_NAME}>{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <Rings className="absolute inset-0 -z-10 size-full" />
      )}

      <div className={cn("pointer-events-none mx-auto grid w-full max-w-[96rem] grid-cols-[minmax(0,1fr)] px-4 pb-16 sm:px-8 min-[900px]:justify-items-end min-[900px]:py-20 lg:px-16", works ? "pt-[23rem]" : "pt-20")}>
        <div ref={words} className="pointer-events-auto w-full max-w-[31rem] max-[899px]:mx-auto">
          <h2 className="mb-5 text-balance font-display text-headline">{priced ? "Start free. Climb when you need to." : "Start with a question"}</h2>
          {priced && (
            <div className="mb-4 rounded-3xl bg-surface p-5 sm:p-7">
              <Segmented label="Plan" value={plan.id} onChange={(id) => setAt(PLANS.findIndex((p) => p.id === id))} options={PLANS.map((p) => ({ value: p.id, label: p.name }))} className="flex w-full [&>button]:h-9 [&>button]:px-2" />
              <p className="mt-5 flex items-baseline gap-2.5">
                <Roll value={price} format={(n) => formatPrice(Math.round(n / 100) * 100, currency)} className="font-display text-[3.25rem] leading-none" />
                <span className="text-muted-foreground">a month</span>
              </p>
              <p className="mt-2 text-sm text-muted-foreground">{planNote(plan, currency, interval)}</p>
              <p className="mt-3 text-pretty text-soft">{plan.tagline}</p>
              <ul className="mb-6 mt-4 grid min-h-[12.5rem] content-start gap-2.5">
                {plan.highlights.map((h, i) => {
                  const Sign = SIGNS[plan.id][i] ?? Check;
                  return (
                    <li key={h} className="flex gap-3">
                      <Sign className="mt-0.5 size-5 shrink-0 text-soft" aria-hidden />
                      <span className="text-pretty">{h}</span>
                    </li>
                  );
                })}
              </ul>
              {/* Made anew with each plan: an address typed for one is not for the next. */}
              <PlanAction key={plan.id} plan={plan} currency={currency} interval={interval} checkout={checkout} />
              <div className="mt-4 flex flex-wrap gap-2">
                <Segmented
                  label="Paid"
                  value={interval}
                  onChange={setInterval}
                  options={[
                    { value: "month", label: "Monthly" },
                    { value: "year", label: "Yearly" },
                  ]}
                />
                <Segmented
                  label="Currency"
                  value={currency}
                  onChange={setCurrency}
                  options={[
                    { value: "USD", label: "Dollars" },
                    { value: "INR", label: "Rupees" },
                  ]}
                />
              </div>
              <PlanTerms />
              <MenuLink href="/pricing" className="mt-2 inline-block text-sm text-soft underline underline-offset-4 hover:text-foreground">
                Everything the plans differ in
              </MenuLink>
            </div>
          )}
          <AskBox ideas={priced ? undefined : ["Which open model is best under $1?", "Build a booking page for my studio"]} />
        </div>
      </div>
    </section>
  );
}
