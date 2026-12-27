/**
 * One file's change, as the Changes pane draws it: its lines, the parts that
 * can be undone by themselves, and rows for one column or two. Pure.
 */
import { diffLines, type DiffLine } from "@/lib/diff";
import { applyHunkDecisions, splitHunks } from "@/lib/engine/changeset";

export interface FileChange {
  path: string;
  /** Null when the file is new. */
  before: string | null;
  /** As it is now. Null when it is gone. */
  after: string | null;
}

export interface FileView {
  lines: DiffLine[];
  added: number;
  removed: number;
  /** The first changed line of every part that can be undone by itself. Empty for a file that is all new, or gone. */
  parts: number[];
}

const allOf = (text: string, type: "add" | "del"): DiffLine[] =>
  text === "" ? [] : text.replace(/\n$/, "").split("\n").map((t, i) => ({ type, text: t, oldNo: type === "del" ? i + 1 : null, newNo: type === "add" ? i + 1 : null }));

export function viewOf({ before, after }: FileChange): FileView {
  const lines = before === null ? allOf(after ?? "", "add") : after === null ? allOf(before, "del") : diffLines(before, after);
  const count = (t: DiffLine["type"]) => lines.reduce((n, l) => n + Number(l.type === t), 0);
  return { lines, added: count("add"), removed: count("del"), parts: before === null || after === null ? [] : partsOf(lines) };
}

/** Where the parts of `splitHunks` begin, in the same order. */
function partsOf(lines: readonly DiffLine[]): number[] {
  const out: number[] = [];
  let quiet = Infinity;
  let closedAt = -1;
  lines.forEach((l, i) => {
    if (l.type === "ctx") return void quiet++;
    // Two unchanged lines still belong to a part, and so do the two after its end.
    if (quiet > 2 && i > closedAt) out.push(i);
    quiet = 0;
    closedAt = i + 2;
  });
  return out;
}

/** The file with one part as it was before, judged against the file as it is now. */
export function withoutPart(change: FileChange, part: number): string {
  const before = change.before ?? "";
  const hunks = splitHunks(change.path, before, change.after ?? "");
  if (hunks[part]) hunks[part].accepted = false;
  return applyHunkDecisions(before, hunks);
}

export type Row =
  /** One line, or an old and a new one beside each other, by their place in `lines`. */
  | { kind: "line"; left: number | null; right: number | null }
  /** Lines left out, which can be shown. */
  | { kind: "gap"; from: number; to: number };

const AROUND = 3;

/** The rows to draw. `opened` are the gaps the person opened, by where they begin. */
export function rowsOf(lines: readonly DiffLine[], sideBySide: boolean, opened: ReadonlySet<number>): Row[] {
  const near = new Uint8Array(lines.length);
  lines.forEach((l, i) => {
    if (l.type !== "ctx") for (let k = Math.max(0, i - AROUND); k <= Math.min(lines.length - 1, i + AROUND); k++) near[k] = 1;
  });
  const rows: Row[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!near[i]) {
      let to = i;
      while (to < lines.length && !near[to]) to++;
      // Hiding one or two lines costs the reader more than showing them.
      if (to - i > 2 && !opened.has(i)) rows.push({ kind: "gap", from: i, to });
      else for (let k = i; k < to; k++) rows.push({ kind: "line", left: k, right: k });
      i = to;
      continue;
    }
    if (!sideBySide || lines[i].type === "ctx") {
      rows.push({ kind: "line", left: i, right: i });
      i++;
      continue;
    }
    const gone: number[] = [];
    const come: number[] = [];
    while (i < lines.length && lines[i].type === "del") gone.push(i++);
    while (i < lines.length && lines[i].type === "add") come.push(i++);
    for (let k = 0; k < Math.max(gone.length, come.length); k++) rows.push({ kind: "line", left: gone[k] ?? null, right: come[k] ?? null });
  }
  return rows;
}

/** "line 12", "lines 3 to 7", and "line 4 as it was" for one that is gone. */
export function whichLines(lines: readonly DiffLine[]): string {
  const now = lines.filter((l) => l.newNo !== null);
  const [from, to] = now.length ? [now[0].newNo!, now.at(-1)!.newNo!] : [lines[0]?.oldNo ?? 0, lines.at(-1)?.oldNo ?? 0];
  return `${from === to ? `line ${from}` : `lines ${from} to ${to}`}${now.length ? "" : " as it was"}`;
}
