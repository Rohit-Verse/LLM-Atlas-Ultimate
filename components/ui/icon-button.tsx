"use client";

import * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  /** What it does. Read out, and shown on hover. */
  label: string;
  /** Shown after the label, e.g. "Ctrl+B". */
  keys?: string;
  /** Pressed or open. */
  on?: boolean;
  side?: "top" | "right" | "bottom" | "left";
}

/** A quiet square button that says what it does on hover. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, keys, on, side = "bottom", className, children, ...rest },
  ref,
) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={ref}
          type="button"
          aria-label={label}
          aria-pressed={on === undefined ? undefined : on}
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors",
            "hover:bg-surface-2 hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4",
            on && "bg-surface-2 text-foreground",
            className,
          )}
          {...rest}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side={side}>
        {label}
        {keys && <span className="ml-2 font-normal text-muted-foreground">{keys}</span>}
      </TooltipContent>
    </Tooltip>
  );
});
