"use client";

import * as React from "react";
import { MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { ContextMenu } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { groupByRecency } from "@/lib/chat/history-groups";
import { cn } from "@/lib/utils";

export interface Recent {
  id: string;
  title: string;
  href: string;
  updatedAt: number;
  pinned?: boolean;
  /** Quiet, under the title: the project it belongs to, or what matched. */
  note?: React.ReactNode;
  /** Something is running in it. */
  busy?: boolean;
}

/**
 * What was there before, newest first, cut by day.
 *
 * One row per conversation and one menu per row; a right click opens the same
 * menu. Rows are real links, so a middle click opens another tab.
 */
export function Recents({
  items,
  activeId,
  empty,
  noun,
  deleteNote,
  onOpen,
  onRename,
  onPin,
  onDelete,
  flat,
}: {
  items: Recent[];
  activeId: string | null;
  empty: React.ReactNode;
  /** "chat" or "task". */
  noun: string;
  /** What goes with it when it is deleted. */
  deleteNote: string;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onPin?: (id: string) => void;
  onDelete: (id: string) => void;
  /** In the order given, without day headings (search results). */
  flat?: boolean;
}) {
  const [editing, setEditing] = React.useState<string | null>(null);
  const [doomed, setDoomed] = React.useState<Recent | null>(null);
  const groups = React.useMemo(() => (flat ? [{ bucket: "", items }] : groupByRecency(items)), [items, flat]);

  if (!items.length) return <div className="px-2.5 py-4 text-sm text-muted-foreground">{empty}</div>;

  const row = (r: Recent) => {
    const actions = [
      ...(onPin ? [{ label: r.pinned ? "Unpin" : "Pin", icon: r.pinned ? PinOff : Pin, onSelect: () => onPin(r.id) }] : []),
      { label: "Rename", icon: Pencil, onSelect: () => setEditing(r.id) },
      { label: "Delete", icon: Trash2, onSelect: () => setDoomed(r), destructive: true, separated: true },
    ];
    if (editing === r.id)
      return (
        <RenameField
          key={r.id}
          value={r.title}
          onDone={(v) => {
            setEditing(null);
            if (v && v !== r.title) onRename(r.id, v);
          }}
        />
      );
    const on = r.id === activeId;
    return (
      <ContextMenu key={r.id} items={actions}>
        <div className={cn("group/row relative rounded-lg", on ? "bg-surface-2" : "hover:bg-surface-2/60")}>
          <a
            href={r.href}
            aria-current={on ? "page" : undefined}
            title={r.title}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onOpen(r.id);
            }}
            className="block rounded-lg px-2.5 py-1.5 pr-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span className="flex items-center gap-2">
              <span className={cn("min-w-0 truncate text-sm", on ? "text-foreground" : "text-foreground/80")}>{r.title}</span>
              {r.busy && <span role="img" aria-label="Working" className="size-1.5 shrink-0 animate-pulse-dot rounded-full bg-action" />}
            </span>
            {r.note && <span className="block truncate text-2xs text-faint">{r.note}</span>}
          </a>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`More for ${r.title}`}
                // There is no hover on touch, so it is always there on a phone.
                className="absolute right-1 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition-opacity hover:bg-surface-3 hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 lg:opacity-0 lg:group-hover/row:opacity-100"
              >
                <MoreHorizontal className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40">
              {actions.map((a) => (
                <React.Fragment key={a.label}>
                  {a.separated && <DropdownMenuSeparator />}
                  <DropdownMenuItem onSelect={a.onSelect} className={cn(a.destructive && "text-danger focus:text-danger")}>
                    <a.icon className={cn(a.destructive && "!text-danger")} />
                    {a.label}
                  </DropdownMenuItem>
                </React.Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenu>
    );
  };

  return (
    <>
      {groups.map((g) => (
        <section key={g.bucket} aria-label={g.bucket || undefined} className="mb-3 space-y-px">
          {g.bucket && <h2 className="px-2.5 pb-1 pt-2 text-2xs font-medium text-faint">{g.bucket}</h2>}
          {g.items.map(row)}
        </section>
      ))}
      <ConfirmDialog
        open={!!doomed}
        onOpenChange={(o) => !o && setDoomed(null)}
        title={`Delete this ${noun}?`}
        description={
          <>
            “{doomed?.title}” {deleteNote} This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (doomed) onDelete(doomed.id);
          setDoomed(null);
        }}
      />
    </>
  );
}

/** Renaming in place: Enter or leaving keeps it, Esc does not. */
export function RenameField({
  value,
  onDone,
  label = "Name",
  className,
}: {
  value: string;
  onDone: (v: string | null) => void;
  label?: string;
  className?: string;
}) {
  const [v, setV] = React.useState(value);
  const finished = React.useRef(false);
  const finish = (out: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(out);
  };
  return (
    <input
      autoFocus
      value={v}
      aria-label={label}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(v.trim() || null);
        else if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        }
      }}
      className={cn("h-8 w-full rounded-lg border border-border-strong bg-background px-2.5 text-sm outline-none", className)}
    />
  );
}
