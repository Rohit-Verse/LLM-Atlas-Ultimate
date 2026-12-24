/** Names beside points, placed so that none covers a point or another name. */

export interface Spot {
  id: string;
  x: number;
  y: number;
  text: string;
}

export interface Placed {
  id: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  text: string;
}

type Box = readonly [x: number, y: number, width: number, height: number];

const LINE = 13;
/** Where a name may go: right, left, above, below, then the corners. */
const PLACES = [
  [10, 4, "start"],
  [-10, 4, "end"],
  [0, -11, "middle"],
  [0, 20, "middle"],
  [8, -8, "start"],
  [-8, -8, "end"],
  [8, 16, "start"],
  [-8, 16, "end"],
] as const;

const LEFT_FIRST = [PLACES[1], PLACES[2], PLACES[5], PLACES[0], PLACES[3], PLACES[4], PLACES[7], PLACES[6]];

const overlap = (a: Box, b: Box) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];

/**
 * `spots` in order of importance: the first gets its name for certain, a later
 * one only where there is room. `points` is every mark on the chart, named or not.
 */
export function placeLabels(
  spots: Spot[],
  points: { x: number; y: number }[],
  { width, height, max = Infinity, letter = 6, bottom = 4, start = 4, side = "start" }: { width: number; height: number; max?: number; letter?: number; bottom?: number; /** Room kept at the left, for a scale. */ start?: number; /** The side tried first: `end` puts a name left of its point. */ side?: "start" | "end" },
): Placed[] {
  const taken: Box[] = points.map((p) => [p.x - 6, p.y - 6, 12, 12]);
  const out: Placed[] = [];
  for (const s of spots) {
    if (out.length >= max) break;
    const w = s.text.length * letter + 4;
    for (const [dx, dy, anchor] of side === "end" ? LEFT_FIRST : PLACES) {
      const left = s.x + dx - (anchor === "end" ? w : anchor === "middle" ? w / 2 : 0);
      const box: Box = [left, s.y + dy - 10, w, LINE];
      const inside = left >= start && left + w <= width - 4 && box[1] >= 4 && box[1] + LINE <= height - bottom;
      if (!inside || taken.some((t) => overlap(box, t))) continue;
      taken.push(box);
      out.push({ id: s.id, x: s.x + dx, y: s.y + dy, anchor, text: s.text });
      break;
    }
  }
  return out;
}
