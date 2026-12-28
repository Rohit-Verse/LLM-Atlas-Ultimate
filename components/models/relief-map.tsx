"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { blendedPrice, modelScore, type CatalogModel } from "@/lib/catalog";
import { useWidth } from "@/lib/hooks/use-width";
import { homeModels } from "@/lib/home/data";
import { onMap } from "@/lib/models/view";
import { setStage, useLandscape } from "@/lib/relief/stage";
import { cn, formatUSD } from "@/lib/utils";

const Land = dynamic(() => import("@/components/relief/land").then((m) => m.Land), { ssr: false });
/** From here on there is room for the list beside the map, and the land lies behind the page. In px, as `split` in the Tailwind config. */
const SPLIT = 960;

/**
 * The room the land is seen in from above. On a wide screen the land itself is
 * the frame's, behind the whole page; on a narrow one it is here, and scrolls
 * with the page.
 */
export function ReliefMap({
  models,
  shown,
  selected,
  hot,
  onHot,
  onPick,
  children,
  className,
}: {
  models: readonly CatalogModel[];
  shown: ReadonlySet<string>;
  selected: string | null;
  hot: string | null;
  onHot: (id: string | null) => void;
  onPick: (id: string) => void;
  /** What was picked. */
  children?: React.ReactNode;
  className?: string;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [wide, setWide] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    const page = box.current?.closest<HTMLElement>("[data-page-scroll]");
    if (width && page) setWide(page.clientWidth >= SPLIT);
  }, [width]);

  const lit = hot ?? selected;
  useLandscape(wide ? "models" : null);
  React.useEffect(() => {
    if (wide) setStage({ shown, hot: lit, onHot, onPick });
  }, [wide, shown, lit, onHot, onPick]);

  const peaks = React.useMemo(() => homeModels(models), [models]);
  const list = React.useMemo(() => onMap(models).sort((a, b) => blendedPrice(a) - blendedPrice(b) || modelScore(a)! - modelScore(b)!), [models]);
  const marks = list.filter((m) => shown.has(m.id));
  const at = marks.find((m) => m.id === lit);
  const top = list.length ? list.reduce((a, m) => (modelScore(m)! > modelScore(a)! ? m : a)) : null;

  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || !marks.length) return;
    const now = marks.findIndex((m) => m.id === hot);
    const last = marks.length - 1;
    const to = { ArrowRight: now + 1, ArrowUp: now + 1, ArrowLeft: now < 0 ? last : now - 1, ArrowDown: now < 0 ? last : now - 1, Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      onHot(marks[Math.max(0, Math.min(last, to))].id);
    } else if ((e.key === "Enter" || e.key === " ") && now >= 0) {
      e.preventDefault();
      onPick(marks[now].id);
    } else if (e.key === "Escape") onHot(null);
  };

  return (
    <div
      ref={box}
      data-room
      role="group"
      tabIndex={0}
      aria-label={`Map of ${list.length} rated models by price, score and date.${top ? ` The highest is ${top.name} at ${modelScore(top)}.` : ""} The arrow keys go from one model to the next, Enter opens it.`}
      onKeyDown={onKey}
      onBlur={(e) => e.target === e.currentTarget && onHot(null)}
      className={cn("relative flex flex-col items-start justify-end gap-2.5 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60", className)}
    >
      {wide === false && <Land models={peaks} view="models" shown={shown} hot={lit} onHot={onHot} onPick={onPick} onWorks={(works) => setStage({ works })} />}
      <div className="relative z-10 max-w-full">{children}</div>
      <p aria-live="polite" data-keep className="tnum relative z-10 rounded-lg bg-background/85 px-3 py-1.5 text-[0.8125rem] leading-snug text-soft">
        {at ? (
          <>
            <b className="font-semibold text-foreground">{at.name}</b>, score {modelScore(at)}, {formatUSD(blendedPrice(at))} per million tokens
          </>
        ) : (
          "A higher peak is a better score. Further right costs more, lower down is newer."
        )}
      </p>
    </div>
  );
}
