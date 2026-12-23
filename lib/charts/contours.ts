/**
 * Contour lines: one routine behind the model map, the home page and the covers
 * of projects, so all three are drawn by the same hand.
 */

/** Heights on a grid, row by row. */
export interface Field {
  values: Float32Array;
  cols: number;
  rows: number;
  max: number;
}

type Segment = (x1: number, y1: number, x2: number, y2: number) => void;

/** A rise in the ground: where it is, how wide, how high. */
export interface Hill {
  x: number;
  y: number;
  width: number;
  height: number;
  rise?: number;
}

/** The ground made by `hills`, sampled every `cell` pixels. */
export function groundOf(hills: Hill[], width: number, height: number, cell: number): Field {
  const cols = Math.ceil(width / cell) + 1;
  const rows = Math.ceil(height / cell) + 1;
  const values = new Float32Array(cols * rows);
  let max = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      let sum = 0;
      for (const h of hills) {
        const q = ((i * cell - h.x) / h.width) ** 2 + ((j * cell - h.y) / h.height) ** 2;
        // Beyond four widths a hill adds nothing one can see.
        if (q < 16) sum += (h.rise ?? 1) * Math.exp(-q / 2);
      }
      values[j * cols + i] = sum;
      if (sum > max) max = sum;
    }
  }
  return { values, cols, rows, max };
}

/** Marching squares: the line where the ground crosses `level`, in cells. */
export function trace({ values: v, cols, rows }: Field, level: number, segment: Segment): void {
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = v[j * cols + i];
      const b = v[j * cols + i + 1];
      const c = v[(j + 1) * cols + i + 1];
      const d = v[(j + 1) * cols + i];
      const corners = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
      if (corners === 0 || corners === 15) continue;
      const top = () => [i + (level - a) / (b - a), j] as const;
      const right = () => [i + 1, j + (level - b) / (c - b)] as const;
      const bottom = () => [i + (level - d) / (c - d), j + 1] as const;
      const left = () => [i, j + (level - a) / (d - a)] as const;
      const line = (p: readonly [number, number], q: readonly [number, number]) => segment(p[0], p[1], q[0], q[1]);
      switch (corners) {
        case 1:
        case 14:
          line(left(), top());
          break;
        case 2:
        case 13:
          line(top(), right());
          break;
        case 3:
        case 12:
          line(left(), right());
          break;
        case 4:
        case 11:
          line(right(), bottom());
          break;
        case 6:
        case 9:
          line(top(), bottom());
          break;
        case 7:
        case 8:
          line(left(), bottom());
          break;
        // A saddle: two corners up, across from each other.
        case 5:
          line(left(), top());
          line(right(), bottom());
          break;
        case 10:
          line(top(), right());
          line(left(), bottom());
          break;
      }
    }
  }
}

/** Always the same numbers for the same name. */
export function seeded(name: string): () => number {
  let h = 2166136261;
  for (const c of name) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COVER_LINES = 8;

/** A small landscape made from a name, as SVG paths from the lowest line up. */
export function coverPaths(name: string, width: number, height: number): string[] {
  const r = seeded(name);
  const peak = { x: width * (0.3 + r() * 0.45), y: height * (0.35 + r() * 0.35), size: 46 + r() * 26 };
  const hills: Hill[] = [
    { x: peak.x, y: peak.y, width: peak.size, height: peak.size * 0.77, rise: 1.5 },
    ...Array.from({ length: 4 }, () => {
      const x = r() * width;
      const y = r() * height;
      const size = 28 + r() * 50;
      return { x, y, width: size, height: size * 0.77, rise: 0.35 + r() * 0.6 };
    }),
  ];
  const cell = 6;
  const ground = groundOf(hills, width, height, cell);
  return Array.from({ length: COVER_LINES }, (_, n) => {
    let d = "";
    trace(ground, (ground.max * (n + 1)) / (COVER_LINES + 0.5), (x1, y1, x2, y2) => {
      d += `M${(x1 * cell).toFixed(1)} ${(y1 * cell).toFixed(1)}L${(x2 * cell).toFixed(1)} ${(y2 * cell).toFixed(1)}`;
    });
    return d;
  });
}
