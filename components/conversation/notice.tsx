"use client";

import * as React from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";

/** One line about the conversation, above the message box, and what can be done about it. */
export function NoticeLine({
  icon,
  children,
  actions = [],
  onDismiss,
  className,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  actions?: { label: string; onClick: () => void }[];
  onDismiss?: () => void;
  className?: string;
}) {
  return (
    <div role="status" className={cn("mb-2 flex min-h-10 items-center gap-2.5 rounded-xl border border-border bg-surface py-1 pl-3 pr-1.5 text-sm text-muted-foreground", className)}>
      {icon && <span className="shrink-0 [&_svg]:size-4">{icon}</span>}
      <span className="min-w-0 flex-1 py-1">{children}</span>
      {actions.map((a) => (
        <button
          key={a.label}
          type="button"
          onClick={a.onClick}
          className="h-8 shrink-0 rounded-lg px-2 font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {a.label}
        </button>
      ))}
      {onDismiss && (
        <IconButton label="Dismiss" side="top" onClick={onDismiss}>
          <X />
        </IconButton>
      )}
    </div>
  );
}
