"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

const KINDS = { added: ["new", "text-success"], modified: ["changed", "text-muted-foreground"], deleted: ["deleted", "text-danger"] } as const;

/** The files that go into a commit. Each can be left out. */
export function CommitFiles({ files, left, onLeft }: { files: readonly { path: string; kind: keyof typeof KINDS }[]; left: ReadonlySet<string>; onLeft: (left: Set<string>) => void }) {
  return (
    <ul className="max-h-52 overflow-y-auto rounded-xl bg-surface-2/60 px-3 py-1.5 text-sm">
      {files.map((c) => (
        <li key={c.path}>
          <label className="flex cursor-pointer items-center gap-2.5 py-1">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-[rgb(var(--action))]"
              checked={!left.has(c.path)}
              onChange={(e) => {
                const next = new Set(left);
                if (e.target.checked) next.delete(c.path);
                else next.add(c.path);
                onLeft(next);
              }}
            />
            <span className="min-w-0 flex-1 truncate" title={c.path}>
              {c.path}
            </span>
            <span className={cn("shrink-0 text-xs", KINDS[c.kind][1])}>{KINDS[c.kind][0]}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function CommitField({ id, label, note, children }: { id: string; label: string; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {note}
    </div>
  );
}
