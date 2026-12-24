"use client";

import * as React from "react";
import { create } from "zustand";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Short, non-blocking notices: "Copied", "Conversation deleted · Undo".
 *
 * Callable from anywhere (`toast("Copied")`) because the things worth a toast
 * — a store action, a tool finishing — are rarely inside the component that
 * would render it. One viewport, mounted once per surface.
 */
export type ToastTone = "neutral" | "success" | "error";

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: { label: string; onClick: () => void };
  durationMs: number;
}

interface ToastState {
  items: ToastItem[];
  push: (t: Omit<ToastItem, "id">) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>()((set) => ({
  items: [],
  push(t) {
    const id = nextId++;
    // Three at most: a burst of notices is noise, and the oldest is stale.
    set((s) => ({ items: [...s.items, { ...t, id }].slice(-3) }));
    return id;
  },
  dismiss(id) {
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
  },
}));

export function toast(
  message: string,
  opts: { tone?: ToastTone; action?: ToastItem["action"]; durationMs?: number } = {},
): number {
  return useToastStore.getState().push({
    message,
    tone: opts.tone ?? "neutral",
    action: opts.action,
    // A notice with an action stays long enough to use it.
    durationMs: opts.durationMs ?? (opts.action ? 6_000 : 2_500),
  });
}

const ICONS = { neutral: Info, success: Check, error: AlertTriangle } as const;

export function Toaster() {
  const items = useToastStore((s) => s.items);
  return (
    <div
      aria-live="polite"
      // Under the header, where nothing is typed or pressed: at the bottom it lay on the message box.
      className="pointer-events-none fixed inset-x-0 top-14 z-[60] flex flex-col items-center gap-2 px-4"
    >
      {items.map((t) => (
        <ToastRow key={t.id} item={t} />
      ))}
    </div>
  );
}

function ToastRow({ item }: { item: ToastItem }) {
  const dismiss = useToastStore((s) => s.dismiss);
  const [hovered, setHovered] = React.useState(false);
  React.useEffect(() => {
    if (hovered) return;
    const t = setTimeout(() => dismiss(item.id), item.durationMs);
    return () => clearTimeout(t);
  }, [hovered, item.id, item.durationMs, dismiss]);
  const Icon = ICONS[item.tone];
  return (
    <div
      role={item.tone === "error" ? "alert" : "status"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl border border-border bg-popover px-3.5 py-2.5 text-sm text-foreground shadow-float animate-in fade-in-0 slide-in-from-top-2"
    >
      <Icon
        className={cn(
          "size-4 shrink-0",
          item.tone === "success" && "text-success",
          item.tone === "error" && "text-danger",
          item.tone === "neutral" && "text-muted-foreground",
        )}
        aria-hidden
      />
      <span className="min-w-0 flex-1">{item.message}</span>
      {item.action && (
        <button
          onClick={() => {
            item.action!.onClick();
            dismiss(item.id);
          }}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-action hover:bg-action/10"
        >
          {item.action.label}
        </button>
      )}
      <button
        onClick={() => dismiss(item.id)}
        aria-label="Dismiss"
        className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
