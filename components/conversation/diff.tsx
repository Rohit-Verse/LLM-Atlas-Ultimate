"use client";

import * as React from "react";
import { ChevronsUpDown } from "lucide-react";
import { diffChunks, diffLines, type DiffLine } from "@/lib/diff";
import { cn } from "@/lib/utils";

/** Rows drawn before "Show the rest": a generated file can be thousands. */
const MAX_ROWS = 400;

/**
 * One file's change: the lines that differ, a little around them, and gaps
 * that open on a click. Line numbers are the new file's, or the old one's for
 * a removed line, so there is one column of them rather than two.
 */
export function FileDiff({
  before,
  after,
  className,
}: {
  before: string | null;
  after: string | null;
  className?: string;
}) {
  const chunks = React.useMemo(() => {
    // A new or deleted file has nothing to compare with: every line is one kind.
    if (before === null || after === null) {
      const type = before === null ? ("add" as const) : ("del" as const);
      const lines = (after ?? before ?? "").replace(/\n$/, "").split("\n");
      return [
        {
          kind: "lines" as const,
          lines: lines.map((text, i): DiffLine => ({ type, text, oldNo: type === "del" ? i + 1 : null, newNo: type === "add" ? i + 1 : null })),
        },
      ];
    }
    return diffChunks(diffLines(before, after));
  }, [before, after]);
  const [opened, setOpened] = React.useState<ReadonlySet<number>>(() => new Set());
  const [all, setAll] = React.useState(false);

  let budget = all ? Infinity : MAX_ROWS;
  const rows: React.ReactNode[] = [];
  chunks.forEach((c, i) => {
    if (budget <= 0) return;
    if (c.kind === "gap" && !opened.has(i)) {
      rows.push(
        <button
          key={`g${i}`}
          type="button"
          onClick={() => setOpened((s) => new Set(s).add(i))}
          className="flex w-full items-center gap-2 bg-surface-2/50 px-3 py-0.5 text-left font-sans text-2xs text-muted-foreground hover:text-foreground"
        >
          <ChevronsUpDown className="size-3" aria-hidden />
          {c.lines.length} unchanged lines
        </button>,
      );
      return;
    }
    c.lines.slice(0, budget).forEach((l, k) => rows.push(<DiffRow key={`${i}:${k}`} line={l} />));
    budget -= c.lines.length;
  });

  return (
    <div className={cn("overflow-auto bg-code font-mono text-xs leading-relaxed", className)}>
      {rows}
      {budget <= 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full bg-surface-2/50 px-3 py-1.5 text-left font-sans text-2xs text-muted-foreground hover:text-foreground"
        >
          Show the rest
        </button>
      )}
    </div>
  );
}

/** What one edit took out and put in. Without line numbers: only the text of the change is known, not where it stood. */
export function EditDiff({ before, after }: { before: string; after: string }) {
  const lines = React.useMemo(() => diffLines(before, after), [before, after]);
  return (
    <div className="max-h-80 overflow-auto rounded-lg bg-code py-1 font-mono text-xs leading-relaxed">
      {lines.slice(0, MAX_ROWS).map((l, i) => (
        <DiffRow key={i} line={l} numbered={false} />
      ))}
    </div>
  );
}

export const DiffRow = React.memo(function DiffRow({ line: l, numbered = true }: { line: DiffLine; numbered?: boolean }) {
  return (
    <div className={cn("flex w-max min-w-full whitespace-pre", l.type === "add" && "bg-success/10", l.type === "del" && "bg-danger/10")}>
      {numbered ? <span className="w-11 shrink-0 select-none pr-2 text-right text-faint">{l.newNo ?? l.oldNo}</span> : <span className="w-2 shrink-0" />}
      <span
        aria-hidden
        className={cn("w-4 shrink-0 select-none", l.type === "add" && "text-success", l.type === "del" && "text-danger")}
      >
        {l.type === "add" ? "+" : l.type === "del" ? "−" : ""}
      </span>
      <span className={cn("pr-3", l.type === "ctx" ? "text-foreground/75" : "text-foreground")}>{l.text || " "}</span>
    </div>
  );
});

/** "+40 −12". Zero sides are left out. */
export function DiffCount({ added, removed, className }: { added: number; removed: number; className?: string }) {
  if (!added && !removed) return null;
  return (
    <span className={cn("tnum inline-flex shrink-0 gap-1.5", className)}>
      {added > 0 && <span className="text-success">+{added}</span>}
      {removed > 0 && <span className="text-danger">−{removed}</span>}
    </span>
  );
}
