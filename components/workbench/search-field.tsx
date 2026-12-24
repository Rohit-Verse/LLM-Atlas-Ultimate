"use client";

import { Search, X } from "lucide-react";

/** The search box at the top of a list. Escape leaves it. */
export function SearchField({
  value,
  onChange,
  onClose,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
  label: string;
}) {
  return (
    <div className="sticky top-0 z-10 -mx-2 bg-surface px-2 pb-1.5 pt-1">
      <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-background pl-2.5 pr-1 focus-within:border-border-strong">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          value={value}
          aria-label={label}
          placeholder={label}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onClose();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
        />
        <button type="button" aria-label="Close search" onClick={onClose} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
