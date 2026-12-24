"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** One of a few ways to see the same thing. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: string }[];
  /** What is chosen, for a screen reader. */
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex gap-0.5 rounded-[0.625rem] bg-surface-2 p-[3px]", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-7 flex-1 whitespace-nowrap rounded-[0.4375rem] px-3 text-sm font-medium transition-colors",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
            o.value === value ? "bg-surface text-foreground ring-1 ring-border-strong" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A condition that is on or off. */
export const Toggle = React.forwardRef<HTMLButtonElement, Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-pressed"> & { on: boolean }>(function Toggle(
  { on, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={on}
      className={cn(
        "inline-flex h-[1.875rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[0.8125rem] transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50 [&_svg]:size-3.5",
        on ? "border-foreground bg-foreground text-background" : "border-border-strong text-soft hover:bg-surface-2 hover:text-foreground",
        className,
      )}
      {...rest}
    />
  );
});
