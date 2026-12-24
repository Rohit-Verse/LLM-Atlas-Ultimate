/**
 * The course drawn as a mountain: one bend for each part, higher as it gets
 * harder. Pure, so the picture is the same on every visit.
 */

/** How high each part ends, for the nine there are. Others are spread evenly. */
const NINE = [0.13, 0.22, 0.34, 0.38, 0.52, 0.6, 0.74, 0.8, 1];

export interface Climb {
  /** Where each part stands, from the left. */
  stops: { x: number; y: number }[];
  /** The slope at any x. `back` is how many contour lines behind the front one. */
  y: (x: number, back?: number) => number;
  /** The slope as a path, from one x to another. */
  path: (back?: number, from?: number, to?: number) => string;
}

export function climb(parts: number, width: number, height: number): Climb {
  const n = Math.max(2, parts);
  const highs = parts === NINE.length ? NINE : Array.from({ length: n }, (_, i) => 0.13 + (0.87 * i) / (n - 1));
  const pad = width < 600 ? 26 : 64;
  const span = width - pad * 2;

  const y = (x: number, back = 0) => {
    const at = Math.max(0, Math.min(n - 1, ((x - pad) / span) * (n - 1)));
    const i = Math.min(n - 2, Math.floor(at));
    const part = at - i;
    const rise = highs[i] + (highs[i + 1] - highs[i]) * part * part * (3 - 2 * part);
    const edge = x < pad ? ((x - pad) / pad) * 0.08 : x > width - pad ? -((x - width + pad) / pad) * 0.24 : 0;
    const rough = Math.sin(x / 37) * 2.5 * (1 - back * 0.1) + Math.sin(x / 91 + back * 0.35) * 4;
    return height - 30 - (rise + edge) * (height - 92) * (1 - back * 0.085) - rough + back * 16;
  };

  const path = (back = 0, from = 0, to = width) => {
    const points: string[] = [];
    for (let x = from; x < to; x += 4) points.push(`${x.toFixed(1)} ${y(x, back).toFixed(1)}`);
    points.push(`${to.toFixed(1)} ${y(to, back).toFixed(1)}`);
    return `M${points.join("L")}`;
  };

  const stops = Array.from({ length: parts }, (_, i) => {
    const x = pad + (i * span) / (n - 1);
    return { x, y: y(x) };
  });
  return { stops, y, path };
}

/** How far along somebody is, in parts: 2.5 is half way from the third to the fourth. */
export function standing(parts: readonly { done: number; total: number }[]): number {
  const at = parts.findIndex((p) => p.done < p.total);
  if (at < 0) return Math.max(0, parts.length - 1);
  if (at === parts.length - 1) return at;
  return at + (parts[at].total ? parts[at].done / parts[at].total : 0);
}
