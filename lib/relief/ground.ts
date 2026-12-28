/**
 * The land of the 3D map: every rated model is a peak. Left to right is price,
 * back to front the day it came out, and its height is its score.
 *
 * Only numbers here, no drawing, so it can be tested. `scene.ts` shows it.
 */

import { seeded } from "@/lib/charts/contours";

export interface ReliefModel {
  id: string;
  name: string;
  score: number;
  /** Dollars per million tokens. More than nothing. */
  price: number;
  /** When it came out, as a date one can parse. */
  date: string;
}

export interface Peak {
  model: ReliefModel | null;
  x: number;
  z: number;
  /** How high, and how wide at its foot. */
  h: number;
  w: number;
}

/** The size of the land, and of the net it is made of. */
export const WIDE = 3.6;
export const DEEP = 2.4;
export const COLS = 300;
export const ROWS = 200;
/** What a peak adds ends here, in its own widths. */
const REACH = 4.6;

const share = (v: number, lo: number, hi: number) => (hi > lo ? (v - lo) / (hi - lo) : 0.5);

export function peaksOf(models: readonly ReliefModel[]): Peak[] {
  const list = models.filter((m) => m.price > 0 && m.score > 0 && Number.isFinite(Date.parse(m.date)));
  // Without a rated model there is still land, always the same.
  if (!list.length) {
    const next = seeded("relief");
    return Array.from({ length: 16 }, () => ({ model: null, x: (next() - 0.5) * WIDE * 0.8, z: (next() - 0.5) * DEEP * 0.7, h: 0.14 + next() ** 2 * 0.42, w: 0.1 + next() * 0.09 }));
  }
  const price = list.map((m) => Math.log10(m.price));
  const day = list.map((m) => Date.parse(m.date));
  const [p0, p1, d0, d1] = [Math.min(...price), Math.max(...price), Math.min(...day), Math.max(...day)];
  const top = Math.max(...list.map((m) => m.score));
  return list.map((model, i) => {
    const s = model.score / top;
    // Two that cost the same and came out together stand a little apart, always the same way.
    const own = seeded(model.id);
    const turn = own() * Math.PI * 2;
    const off = 0.03 + own() * 0.07;
    return {
      model,
      x: (share(price[i], p0, p1) - 0.5) * WIDE * 0.8 + Math.cos(turn) * off,
      z: (share(day[i], d0, d1) - 0.5) * DEEP * 0.66 + Math.sin(turn) * off,
      h: 0.1 + s ** 1.7 * 0.62,
      w: 0.09 + s * 0.085,
    };
  });
}

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const smooth = (x: number, y: number) => {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const v = g * g * (3 - 2 * g);
  const a = hash(i, j);
  const b = hash(i + 1, j);
  const c = hash(i, j + 1);
  const d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};
/** Sharp ridges, as weather leaves them. */
const ridged = (x: number, y: number) => {
  let sum = 0;
  let size = 0.5;
  let fine = 1;
  for (let o = 0; o < 5; o++) {
    sum += size * (1 - Math.abs(smooth(x * fine + o * 17, y * fine - o * 9) * 2 - 1));
    fine *= 2.05;
    size *= 0.5;
  }
  return sum;
};

export interface Ground {
  /** The height at every knot of the net, row after row from the back. Under 0 is sea. */
  heights: Float32Array;
  /** How steep it is there, to the right and to the front. */
  slopes: Float32Array;
  /** Builds the land again with each peak at a share of its height, 0 to 1. */
  raise: (shares: ArrayLike<number>) => void;
  /** The height of the land at a place, never under the sea. */
  at: (x: number, z: number) => number;
}

export const knot = (i: number, j: number): [number, number] => [(i / (COLS - 1) - 0.5) * WIDE, (j / (ROWS - 1) - 0.5) * DEEP];
const colOf = (x: number) => (x / WIDE + 0.5) * (COLS - 1);
const rowOf = (z: number) => (z / DEEP + 0.5) * (ROWS - 1);

/** What does not change with the peaks, and is the same for every land: worked out once. */
let rock: { rough: Float32Array; edge: Float32Array } | null = null;
function* rockOf(): Generator<void, { rough: Float32Array; edge: Float32Array }> {
  if (rock) return rock;
  const rough = new Float32Array(COLS * ROWS);
  const edge = new Float32Array(COLS * ROWS);
  for (let j = 0; j < ROWS; j++) {
    const z = knot(0, j)[1];
    for (let i = 0; i < COLS; i++) {
      const x = (i / (COLS - 1) - 0.5) * WIDE;
      rough[j * COLS + i] = ridged(x * 3.1 + 4, z * 3.1 + 2);
      edge[j * COLS + i] = Math.max(0, 1 - Math.max(Math.abs(x) / (WIDE / 2), Math.abs(z) / (DEEP / 2)) ** 5);
    }
    if (j % 8 === 7) yield;
  }
  return (rock = { rough, edge });
}

/** The land, all in one go. */
export function groundOf(peaks: readonly Peak[]): Ground {
  const work = build(peaks);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

/** At most so long at a time, in milliseconds. A page that is being scrolled has 16 for everything. */
const SLICE = 5;

/** The land, in small pieces with room for the page in between: it takes as long as several pictures. */
export async function groundSoon(peaks: readonly Peak[]): Promise<Ground> {
  const work = build(peaks);
  for (let since = performance.now(); ; ) {
    const { done, value } = work.next();
    if (done) return value;
    if (performance.now() - since < SLICE) continue;
    await new Promise((go) => setTimeout(go));
    since = performance.now();
  }
}

function* build(peaks: readonly Peak[]): Generator<void, Ground> {
  const n = COLS * ROWS;
  const heights = new Float32Array(n);
  const slopes = new Float32Array(n * 2);
  const sum = new Float32Array(n);
  const { rough, edge } = yield* rockOf();
  // Each peak's own part of the net, cubed: adding cubes joins neighbours without one hiding the other.
  const parts: { from: { i: number; j: number }; cols: number; cubes: Float32Array }[] = [];
  for (const p of peaks) {
    const from = { i: Math.max(0, Math.floor(colOf(p.x - p.w * REACH))), j: Math.max(0, Math.floor(rowOf(p.z - p.w * REACH))) };
    const to = { i: Math.min(COLS - 1, Math.ceil(colOf(p.x + p.w * REACH))), j: Math.min(ROWS - 1, Math.ceil(rowOf(p.z + p.w * REACH))) };
    const cols = to.i - from.i + 1;
    const cubes = new Float32Array(cols * (to.j - from.j + 1));
    for (let j = from.j; j <= to.j; j++) {
      const deep = ((knot(0, j)[1] - p.z) / (p.w * 0.92)) ** 2;
      for (let i = from.i; i <= to.i; i++) {
        const q = (((i / (COLS - 1) - 0.5) * WIDE - p.x) / p.w) ** 2 + deep;
        cubes[(j - from.j) * cols + i - from.i] = (p.h * Math.exp(-(q ** 0.72) * 0.85)) ** 3;
      }
    }
    parts.push({ from, cols, cubes });
    yield;
  }

  const raise = (shares: ArrayLike<number>) => {
    sum.fill(0);
    parts.forEach(({ from, cols, cubes }, k) => {
      const share3 = shares[k] ** 3;
      if (share3 <= 0) return;
      for (let c = 0, at = from.j * COLS + from.i; c < cubes.length; c += cols, at += COLS) for (let i = 0; i < cols; i++) sum[at + i] += cubes[c + i] * share3;
    });
    for (let k = 0; k < n; k++) heights[k] = (Math.cbrt(sum[k]) * (0.72 + rough[k] * 0.4) + (rough[k] - 0.55) * 0.075) * edge[k] - 0.012 - (1 - edge[k]) * 0.05;
    const [dx, dz] = [(2 * WIDE) / (COLS - 1), (2 * DEEP) / (ROWS - 1)];
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++) {
        const k = j * COLS + i;
        slopes[k * 2] = (heights[j * COLS + Math.min(COLS - 1, i + 1)] - heights[j * COLS + Math.max(0, i - 1)]) / dx;
        slopes[k * 2 + 1] = (heights[Math.min(ROWS - 1, j + 1) * COLS + i] - heights[Math.max(0, j - 1) * COLS + i]) / dz;
      }
  };
  raise(peaks.map(() => 1));

  const at = (x: number, z: number) => {
    const u = colOf(x);
    const v = rowOf(z);
    const i = Math.floor(u);
    const j = Math.floor(v);
    if (i < 0 || j < 0 || i >= COLS - 1 || j >= ROWS - 1) return 0;
    const [f, g, k] = [u - i, v - j, j * COLS + i];
    return Math.max(0, (heights[k] * (1 - f) + heights[k + 1] * f) * (1 - g) + (heights[k + COLS] * (1 - f) + heights[k + COLS + 1] * f) * g);
  };
  return { heights, slopes, raise, at };
}
