"use client";

/** Working pieces of Atlas, to try before anything is asked. */

import * as React from "react";
import { useRouter } from "next/navigation";
import { BarList } from "@/components/charts/bar-list";
import { Slider } from "@/components/ui/slider";
import { modelHref } from "@/lib/catalog/links";
import { MakerMark } from "@/components/brand/maker-mark";
import { MenuLink } from "@/components/nav/app-link";
import type { HomeModel } from "@/lib/home/data";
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
              <Fact name="Released" last>{new Date(m.date).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</Fact>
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
