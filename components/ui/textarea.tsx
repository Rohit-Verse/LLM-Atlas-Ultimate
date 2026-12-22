"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A textarea that grows with its content, up to `maxRows`, then scrolls.
 *
 * Sized from `scrollHeight` after every value change rather than with a hidden
 * mirror element, which is exact for any font and needs no measuring div.
 */
export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea"> & { autoGrow?: boolean; maxRows?: number }
>(({ className, autoGrow = false, maxRows = 12, value, ...props }, forwarded) => {
  const inner = React.useRef<HTMLTextAreaElement | null>(null);
  const setRef = React.useCallback(
    (el: HTMLTextAreaElement | null) => {
      inner.current = el;
      if (typeof forwarded === "function") forwarded(el);
      else if (forwarded) forwarded.current = el;
    },
    [forwarded],
  );

  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!autoGrow || !el) return;
    const line = parseFloat(getComputedStyle(el).lineHeight) || 20;
    const pad =
      parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom);
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, line * maxRows + pad)}px`;
  }, [value, autoGrow, maxRows]);

  return (
    <textarea
      ref={setRef}
      value={value}
      className={cn(
        "flex w-full rounded-xl border border-border bg-surface-2/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        autoGrow && "resize-none overflow-y-auto",
        className,
      )}
      {...props}
    />
  );
});
Textarea.displayName = "Textarea";
