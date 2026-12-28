"use client";

/** Working pieces of Atlas, to try before anything is asked. */

import * as React from "react";
import { useRouter } from "next/navigation";
import { BarList } from "@/components/charts/bar-list";
import { BestLine, Names, Plot } from "@/components/charts/plot";
import { Slider } from "@/components/ui/slider";
import { modelHref } from "@/lib/catalog/links";
import { placeLabels } from "@/lib/charts/labels";
import { MakerMark } from "@/components/brand/maker-mark";
import { MenuLink } from "@/components/nav/app-link";
import type { HomeModel } from "@/lib/home/data";
import { LOOKS, TIMER } from "@/lib/home/timer";
import { useWidth } from "@/lib/hooks/use-width";
import { navigateTo } from "@/lib/nav/document-routes";
import { cn, formatContext, formatUSD } from "@/lib/utils";

const PRICES = [0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20];
const dollars = (p: number) => formatUSD(p);

function useOpenModel() {
  const router = useRouter();
  return (id: string) => navigateTo(modelHref(id), router.push);
}

/** The strongest open models for a price, as an answer in Chat shows them. */
export function RankPiece({ models }: { models: readonly HomeModel[] }) {
  const open = useOpenModel();
  const [at, setAt] = React.useState(PRICES.indexOf(1));
  const price = PRICES[at];
  const list = models.filter((m) => m.open && m.price <= price).slice(0, 5);
  return (
    <div className="rounded-3xl bg-surface p-5 sm:p-7">
      <div className="mb-3 flex items-center gap-4">
        <span className="shrink-0 font-medium" id="most">
          Most I would pay
        </span>
        <Slider aria-labelledby="most" value={[at]} min={0} max={PRICES.length - 1} step={1} onValueChange={([v]) => setAt(v)} />
        <span className="tnum w-14 shrink-0 text-right font-medium">{dollars(price)}</span>
      </div>
      <BarList label={`Open models up to ${dollars(price)}`} max={models[0]?.score} rows={list.map((m) => ({ id: m.id, label: m.name, mark: <MakerMark maker={m.maker} size={18} />, value: m.score, note: dollars(m.price), onClick: () => open(m.id) }))} />
      <p aria-live="polite" className="mt-3 text-sm text-muted-foreground">
        {list.length ? `${list[0].name} is the strongest open model up to ${dollars(price)}. ` : "No rated open model costs that little. "}
        Scores by Artificial Analysis; price per million tokens, three parts input to one part output.
      </p>
    </div>
  );
}

/** A few models next to each other, each better at something said beside it. */
export function SideBySide({ models }: { models: readonly HomeModel[] }) {
  const score = Math.max(...models.map((m) => m.score));
  const price = Math.min(...models.map((m) => m.price));
  return (
    <ul className="grid overflow-hidden rounded-3xl bg-surface md:grid-cols-3">
      {models.map((m) => (
        <li key={m.id} className="border-border max-md:border-t max-md:first:border-0 md:border-l md:first:border-0">
          <MenuLink href={modelHref(m.id)} className="group block h-full p-6 transition-colors hover:bg-surface-2/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 sm:p-8 lg:p-10">
            <MakerMark maker={m.maker} size={36} />
            <h3 className="mt-5 text-xl font-semibold tracking-[-0.01em] group-hover:underline group-hover:underline-offset-4">{m.name}</h3>
            <p className="text-sm text-muted-foreground">{m.maker}</p>
            <dl className="mt-7 grid grid-cols-2 gap-x-4 gap-y-6">
              <Fact name="Score" best={m.score === score && "the strongest"}>{m.score}</Fact>
              <Fact name="Per million tokens" best={m.price === price && "costs the least"}>{dollars(m.price)}</Fact>
              <Fact name="Reads at once" last>{formatContext(m.reads)}</Fact>
              <Fact name="Released" last>{when(Date.parse(m.date), "month")}</Fact>
            </dl>
          </MenuLink>
        </li>
      ))}
    </ul>
  );
}

function Fact({ name, best, last, children }: { name: string; best?: string | false; /** Nothing stands under it. */ last?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className={cn("tnum mt-0.5 text-[1.375rem] font-semibold leading-tight tracking-[-0.02em] lg:text-[1.75rem]", best && "text-success")}>
        {children}
        {/* Room for the words is kept in every column, or the rows would not line up. */}
        {!last && <span className={cn("block text-sm font-normal tracking-normal", !best && "max-md:hidden")}>{best || "\u00a0"}</span>}
      </dd>
    </div>
  );
}

/** An app like the ones Code makes, running, with changes one can ask for. */
export function AppPiece() {
  const frame = React.useRef<HTMLIFrameElement>(null);
  return (
    <div className="overflow-hidden rounded-3xl bg-surface">
      <iframe ref={frame} title="Pomodoro timer, running" srcDoc={TIMER} sandbox="allow-scripts" loading="lazy" className="block h-[26rem] w-full border-0" />
      <div className="flex flex-wrap gap-2 p-4">
        {LOOKS.map((l) => (
          <button
            key={l.label}
            type="button"
            onClick={() => frame.current?.contentWindow?.postMessage(l.set, "*")}
            className="h-10 rounded-full bg-surface-2 px-4 text-sm text-soft transition-colors hover:bg-surface-3 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const DAY = 86_400_000;
const when = (t: number, style: "day" | "month") => new Date(t).toLocaleDateString("en-GB", { day: style === "day" ? "numeric" : undefined, month: "short", year: style === "day" ? "numeric" : undefined, timeZone: "UTC" });

/** The rated models on the day each came out, and the best score there was until then. */
export function ArrivalsPiece({ models }: { models: readonly HomeModel[] }) {
  const open = useOpenModel();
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
      onPick={open}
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
