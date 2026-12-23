/**
 * Line diffs, for the change views, the step details and the agent's own
 * "+12 -3" counts.
 *
 * Myers' algorithm on interned lines, after trimming what the two texts share
 * at each end. The table it replaced grew with the product of both lengths, so
 * two versions of one 5,000-line file took 25 million cells to say that a line
 * had moved.
 */

export interface DiffLine {
  type: "ctx" | "add" | "del";
  text: string;
  /** 1-based line numbers in old / new file (null when absent on that side). */
  oldNo: number | null;
  newNo: number | null;
}

/**
 * Edits looked for before giving up on a minimal answer. Past this the two
 * texts have little in common, and "all of this went, all of that came" is
 * both quick to work out and what a reader would say.
 */
const MAX_EDITS = 1_500;

/** For each line of `a` that survives, its partner in `b`, in order. */
function matches(a: Int32Array, b: Int32Array): [number, number][] {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return [];
  const limit = Math.min(n + m, MAX_EDITS);
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  search: for (let d = 0; d <= limit; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break search;
      }
    }
  }
  if (found < 0) return [];

  const out: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0 && (x > 0 || y > 0); d--) {
    // `trace[d]` holds diagonals -d-1..d+1 as they were before step d.
    const row = trace[d];
    const at = (k: number) => row[k + d + 1];
    const k = x - y;
    const prev = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const px = d === 0 ? 0 : at(prev);
    const py = d === 0 ? 0 : px - prev;
    while (x > px && y > py) {
      x--;
      y--;
      out.push([x, y]);
    }
    x = px;
    y = py;
  }
  return out.reverse();
}

/** Line-level diff of two texts. */
export function diffLines(oldStr: string, newStr: string): DiffLine[] {
  const a = oldStr.split("\n");
  const b = newStr.split("\n");
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let tail = 0;
  while (tail < a.length - top && tail < b.length - top && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const ids = new Map<string, number>();
  const intern = (lines: string[]) =>
    Int32Array.from(lines, (l) => {
      let id = ids.get(l);
      if (id === undefined) ids.set(l, (id = ids.size));
      return id;
    });
  const midA = a.slice(top, a.length - tail);
  const midB = b.slice(top, b.length - tail);
  const pairs = matches(intern(midA), intern(midB));

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  const ctx = () => out.push({ type: "ctx", text: a[i], oldNo: ++i, newNo: ++j });
  const until = (oldTo: number, newTo: number) => {
    while (i < oldTo) out.push({ type: "del", text: a[i], oldNo: ++i, newNo: null });
    while (j < newTo) out.push({ type: "add", text: b[j], oldNo: null, newNo: ++j });
  };
  while (i < top) ctx();
  for (const [x, y] of pairs) {
    until(top + x, top + y);
    ctx();
  }
  until(a.length - tail, b.length - tail);
  while (i < a.length) ctx();
  return out;
}

export function diffStat(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.type === "add") added++;
    else if (l.type === "del") removed++;
  }
  return { added, removed };
}

/** A run of lines to show, or how many unchanged ones were left out. */
export type DiffChunk = { kind: "lines"; lines: DiffLine[] } | { kind: "gap"; lines: DiffLine[] };

/** The changes with a little around them, and gaps in between that can be opened. */
export function diffChunks(lines: readonly DiffLine[], context = 3): DiffChunk[] {
  const keep = new Uint8Array(lines.length);
  lines.forEach((l, i) => {
    if (l.type === "ctx") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = 1;
  });
  const out: DiffChunk[] = [];
  let at = 0;
  while (at < lines.length) {
    let end = at;
    while (end < lines.length && keep[end] === keep[at]) end++;
    const run = lines.slice(at, end);
    // Hiding one or two lines costs the reader more than showing them.
    out.push({ kind: keep[at] || run.length <= 2 ? "lines" : "gap", lines: run });
    at = end;
  }
  // Neighbouring runs of the same kind read as one.
  return out.reduce<DiffChunk[]>((acc, c) => {
    const last = acc[acc.length - 1];
    if (last && last.kind === c.kind) last.lines = [...last.lines, ...c.lines];
    else acc.push({ ...c });
    return acc;
  }, []);
}
