/**
 * The lands of the home page: the three summits of what Atlas is for, the range
 * of models that grows with time, and the mountain of the plans. Only numbers
 * here; `components/home/` shows them.
 */

import type { HomeModel } from "@/lib/home/data";
import { seeded } from "@/lib/charts/contours";
import { DEEP, WIDE, type Peak } from "@/lib/relief/ground";

const DAY = 86_400_000;
export const bare = (x: number, z: number, h: number, w: number): Peak => ({ model: null, x, z, h, w });

/** A way up the front of a mountain, in bends: 0 at its foot, 1 on top. */
export function trail(m: Pick<Peak, "x" | "z" | "w">, bends = 2.3, wide = 0.78): (s: number) => [x: number, z: number] {
  return (s) => {
    const far = m.w * 1.75 * Math.max(0, 1 - s) ** 0.85;
    const turn = wide * Math.sin(s * Math.PI * bends + 0.4) * (1 - s * 0.35);
    return [m.x + Math.sin(turn) * far, m.z + Math.cos(turn) * far];
  };
}

export interface Range {
  peaks: Peak[];
  /** When each rises, 0 to 1. The ones that were there before stand from the start. */
  born: number[];
  models: HomeModel[];
  /** The first day of the story, at midnight UTC, and how many there are. */
  start: number;
  days: number;
  months: { x: number; at: number; text: string }[];
}

/** Longer ago than this, and a model stands there when the story begins. */
const LONGEST = 200;

const across = (t: number) => (Math.min(1, Math.max(0, t)) - 0.5) * WIDE * 0.8;

/** Models as a range of mountains: left to right the day each came out, cheaper ones to the front, better ones higher. */
export function rangeOf(all: readonly HomeModel[]): Range | null {
  const models = all.filter((m) => Number.isFinite(Date.parse(m.date))).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  if (models.length < 5) return null;
  const last = Date.parse(models.at(-1)!.date);
  const start = Math.max(Date.parse(models[0].date), last - LONGEST * DAY) - 5 * DAY;
  const span = last - start;
  if (span < 20 * DAY) return null;
  const price = models.map((m) => Math.log10(m.price));
  const [p0, p1] = [Math.min(...price), Math.max(...price)];
  const top = Math.max(...models.map((m) => m.score));
  const born = models.map((m) => (Date.parse(m.date) - start) / span);
  const peaks = models.map((m, i) => {
    // Two that came out together at one price stand a little apart, always the same way.
    const own = seeded(m.id);
    const turn = own() * Math.PI * 2;
    const off = 0.03 + own() * 0.06;
    const s = m.score / top;
    const dear = p1 > p0 ? (price[i] - p0) / (p1 - p0) : 0.5;
    return bare(across(born[i]) + Math.cos(turn) * off, (0.5 - dear) * DEEP * 0.62 + Math.sin(turn) * off, 0.1 + s ** 1.7 * 0.62, 0.085 + s * 0.075);
  });
  const months: Range["months"] = [];
  const first = new Date(start);
  for (let n = 1; ; n++) {
    const t = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + n, 1);
    if (t > last) break;
    months.push({ x: across((t - start) / span), at: (t - start) / span, text: new Date(t).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }) });
  }
  return { peaks, born, models, start, days: Math.round(span / DAY), months };
}

/** What there was on a day of the story, in a sentence. */
export function onDay(range: Range, day: number): { date: string; text: string } {
  const until = range.start + day * DAY + DAY - 1;
  const there = range.models.filter((m) => Date.parse(m.date) <= until);
  const best = there.reduce<HomeModel | null>((a, m) => (!a || m.score > a.score || (m.score === a.score && m.price < a.price) ? m : a), null);
  return {
    date: new Date(range.start + day * DAY).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }),
    text: best ? `${there.length} rated ${there.length === 1 ? "model" : "models"}. ${best.name} stands highest, with ${best.score}.` : "The sea is still empty.",
  };
}
