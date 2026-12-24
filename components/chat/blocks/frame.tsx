"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** What a live answer sits in. */
export function Frame({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={label} className={cn("my-3 rounded-xl border border-border bg-surface px-4 pb-3.5 pt-4 text-sm", className)}>
      {children}
    </section>
  );
}

/** What to ask next. Pressing one sends it. */
export function NextSteps({ items }: { items: { label: string; onClick: () => void }[] }) {
  if (!items.length) return null;
  return (
    <div className="my-3 flex flex-wrap gap-2">
      {items.map((i) => (
        <button
          key={i.label}
          type="button"
          onClick={i.onClick}
          className="min-h-8 rounded-lg border border-border px-3 text-left text-sm text-soft transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}
