"use client";

import * as React from "react";
import { Check, ChevronRight, ChevronsUpDown, FileMinus2, FilePlus2, FileText, MessageSquarePlus, SquareArrowOutUpRight, Undo2 } from "lucide-react";
import { DiffCount } from "@/components/conversation/diff";
import { IconButton } from "@/components/ui/icon-button";
import { colour, type Word } from "@/lib/changes/colour";
import { rowsOf, whichLines, type FileChange, type FileView } from "@/lib/changes/view";
import type { DiffLine } from "@/lib/diff";
import { cn } from "@/lib/utils";
import { ofLines, type PointedAt } from "@/lib/workbench/context";
import { CommentBox } from "./comment-box";

/** Rows drawn before "Show the rest": a generated file can be thousands. */
const MOST = 600;

type Colours = { old: Word[][] | null; now: Word[][] | null };

function useColours({ path, before, after }: FileChange, on: boolean): Colours {
  const [found, setFound] = React.useState<Colours>({ old: null, now: null });
  React.useEffect(() => {
    if (!on) return;
    let live = true;
    void Promise.all([colour(path, before ?? ""), colour(path, after ?? "")]).then(([old, now]) => live && setFound({ old, now }));
    return () => {
      live = false;
    };
  }, [path, before, after, on]);
  return found;
}

export interface FileChangeProps {
  change: FileChange;
  view: FileView;
  sideBySide: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** Nothing can be undone while Atlas works on the files. */
  busy: boolean;
  onPoint: (what: PointedAt) => void;
  onUndo: () => void;
  onUndoPart: (part: number) => void;
  onLooked?: () => void;
  onShowFile?: () => void;
}

/** One file of the Changes pane: what it is called, its lines, and what can be done with them. */
export const FileChangeCard = React.memo(function FileChangeCard({ change, view, sideBySide, open, onOpen, busy, onPoint, onUndo, onUndoPart, onLooked, onShowFile }: FileChangeProps) {
  const { path, before, after } = change;
  const { lines, parts } = view;
  const Icon = before === null ? FilePlus2 : after === null ? FileMinus2 : FileText;
  const at = path.lastIndexOf("/") + 1;
  const [opened, setOpened] = React.useState<ReadonlySet<number>>(() => new Set());
  const [all, setAll] = React.useState(false);
  /** The lines picked, as places in `lines`. `asking` when they are, and their comment is written. */
  const [picked, setPicked] = React.useState<{ from: number; to: number; asking: boolean } | null>(null);
  React.useEffect(() => {
    setPicked(null);
    setOpened(new Set());
  }, [lines]);
  const [low, high] = picked ? [Math.min(picked.from, picked.to), Math.max(picked.from, picked.to)] : [-1, -1];

  const colours = useColours(change, open);
  const rows = React.useMemo(() => (open ? rowsOf(lines, sideBySide, opened) : []), [lines, sideBySide, opened, open]);
  const partAt = React.useMemo(() => new Map(parts.map((line, i) => [line, i])), [parts]);

  // Ends wherever the finger or the mouse is let go.
  const picking = !!picked && !picked.asking;
  React.useEffect(() => {
    if (!picking) return;
    const end = () => setPicked((p) => p && { ...p, asking: true });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [picking]);

  /** The lines of a part, as its button comments on them. */
  const partLines = (line: number): [number, number] => {
    let end = line;
    let quiet = 0;
    for (let i = line; i < lines.length && quiet < 3; i++) {
      if (lines[i].type === "ctx") quiet++;
      else {
        quiet = 0;
        end = i;
      }
    }
    return [line, end];
  };

  const cell = (i: number | null, side: "one" | "left" | "right") => {
    const l = i === null ? null : lines[i];
    if (!l) return <span className={cn("min-w-0 flex-1 bg-surface-2/40", side === "right" && "border-l border-border")} />;
    const on = i! >= low && i! <= high;
    return (
      <span className={cn("flex min-w-0 flex-1", l.type === "add" && "bg-success/10", l.type === "del" && "bg-danger/10", on && "bg-action/15", side === "right" && "border-l border-border")}>
        <button
          type="button"
          // With the keyboard, the buttons of a part and of the file do the same.
          tabIndex={-1}
          aria-label={`Comment on ${whichLines([l])}`}
          onPointerDown={(e) => {
            if (e.button) return;
            e.currentTarget.releasePointerCapture?.(e.pointerId);
            e.preventDefault();
            setPicked((p) => ({ from: e.shiftKey && p ? p.from : i!, to: i!, asking: false }));
          }}
          onPointerEnter={() => picking && setPicked((p) => p && { ...p, to: i! })}
          className={cn("w-11 shrink-0 cursor-pointer touch-manipulation select-none pr-2 text-right align-top text-faint transition-colors hover:bg-action/20 hover:text-foreground", on && "text-foreground")}
        >
          {side === "left" ? l.oldNo : (l.newNo ?? l.oldNo)}
        </button>
        <span aria-hidden className={cn("w-4 shrink-0 select-none", l.type === "add" && "text-success", l.type === "del" && "text-danger")}>
          {l.type === "add" ? "+" : l.type === "del" ? "−" : ""}
        </span>
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words pr-3 [overflow-wrap:anywhere]">
          <Words line={l} colours={colours} />
        </span>
      </span>
    );
  };

  const body: React.ReactNode[] = [];
  const shown = all ? rows : rows.slice(0, MOST);
  for (const r of shown) {
    if (r.kind === "gap") {
      body.push(
        <button
          key={`g${r.from}`}
          type="button"
          onClick={() => setOpened((s) => new Set(s).add(r.from))}
          className="flex w-full items-center gap-2 bg-surface-2/50 px-3 py-1 text-left font-sans text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
        >
          <ChevronsUpDown className="size-3.5" aria-hidden />
          {r.to - r.from} unchanged lines
        </button>,
      );
      continue;
    }
    const part = partAt.get(r.left ?? -1) ?? partAt.get(r.right ?? -1);
    const end = Math.max(r.left ?? -1, r.right ?? -1);
    const start = part === undefined ? -1 : parts[part];
    body.push(
      <div key={`${r.left}:${r.right}`} className={cn("group/row relative flex", part !== undefined && "group/part")}>
        {sideBySide ? (
          <>
            {cell(r.left, "left")}
            {cell(r.right, "right")}
          </>
        ) : (
          cell(r.left, "one")
        )}
        {part !== undefined && (
          <span className="absolute right-1.5 top-0 z-[1] flex -translate-y-1/2 rounded-lg border border-border bg-popover opacity-0 transition-opacity focus-within:opacity-100 group-hover/part:opacity-100 [@media(hover:none)]:opacity-100">
            <IconButton
              label="Comment on this part"
              side="top"
              className="size-7 [&_svg]:size-3.5"
              onClick={() => {
                const [from, to] = partLines(start);
                setPicked({ from, to, asking: true });
              }}
            >
              <MessageSquarePlus />
            </IconButton>
            {parts.length > 1 && (
              <IconButton label="Undo this part" side="top" className="size-7 [&_svg]:size-3.5" disabled={busy} onClick={() => onUndoPart(part)}>
                <Undo2 />
              </IconButton>
            )}
          </span>
        )}
      </div>,
    );
    // Under the last line that was picked, or of a pair the later one.
    if (picked?.asking && ((r.left ?? -1) === high || (r.right ?? -1) === high) && end >= high) {
      const mine = lines.slice(low, high + 1);
      const where = whichLines(mine);
      body.push(
        <CommentBox
          key="comment"
          className="mx-3 my-2 max-w-xl"
          about={`${path.slice(at)}, ${where}`}
          onCancel={() => setPicked(null)}
          onAdd={(comment) => {
            const changed = mine.some((l) => l.type !== "ctx");
            const text = mine.map((l) => (changed ? `${l.type === "add" ? "+" : l.type === "del" ? "-" : " "} ${l.text}` : l.text)).join("\n");
            onPoint(ofLines(crypto.randomUUID(), path, where, text, comment));
            setPicked(null);
          }}
        />,
      );
    }
  }

  return (
    <section aria-label={path} className="border-b border-border">
      <div className="sticky top-0 z-[2] flex h-10 items-center gap-0.5 bg-background pl-1.5 pr-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onOpen(!open)}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left text-sm transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <Icon aria-hidden className={cn("size-4 shrink-0", before === null ? "text-success" : after === null ? "text-danger" : "text-muted-foreground")} />
          <span className="flex min-w-0" title={path}>
            <span className="truncate text-muted-foreground">{path.slice(0, at)}</span>
            <span className="shrink-0 text-foreground">{path.slice(at)}</span>
          </span>
          <span className="sr-only">{before === null ? "new file" : after === null ? "deleted" : "changed"}</span>
          <DiffCount added={view.added} removed={view.removed} className="text-xs" />
        </button>
        {onShowFile && after !== null && (
          <IconButton label="Open the file" onClick={onShowFile}>
            <SquareArrowOutUpRight />
          </IconButton>
        )}
        <IconButton label={before === null ? "Undo: remove the file" : "Undo this file"} disabled={busy} onClick={onUndo}>
          <Undo2 />
        </IconButton>
        {onLooked && (
          <IconButton label="Looked at: take it off the list" disabled={busy} onClick={onLooked}>
            <Check />
          </IconButton>
        )}
      </div>
      {open && (
        <div className={cn("bg-code py-1 font-mono text-xs leading-relaxed", picking && "select-none")}>
          {body}
          {rows.length > shown.length && (
            <button type="button" onClick={() => setAll(true)} className="w-full bg-surface-2/50 px-3 py-2 text-left font-sans text-xs text-muted-foreground transition-colors hover:text-foreground">
              Show the other {(rows.length - shown.length).toLocaleString("en-US")} lines
            </button>
          )}
          {!lines.length && <p className="px-3 py-2 font-sans text-sm text-muted-foreground">The file is empty.</p>}
        </div>
      )}
    </section>
  );
});

function Words({ line: l, colours }: { line: DiffLine; colours: Colours }) {
  const words = l.newNo !== null ? colours.now?.[l.newNo - 1] : colours.old?.[l.oldNo! - 1];
  if (!words) return <>{l.text || " "}</>;
  return <>{words.length ? words.map((w, i) => (w.look ? <span key={i} className={w.look}>{w.text}</span> : w.text)) : " "}</>;
}
