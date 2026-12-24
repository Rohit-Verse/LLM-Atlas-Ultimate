"use client";

import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { cn } from "@/lib/utils";

const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
  // What it sets, and its value in words. They belong on the part that has the focus.
>(({ className, "aria-label": label, "aria-labelledby": labelledBy, "aria-valuetext": valueText, ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    className={cn(
      "relative flex w-full touch-none select-none items-center",
      className,
    )}
    {...props}
  >
    <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-surface-3">
      <SliderPrimitive.Range className="absolute h-full bg-soft" />
    </SliderPrimitive.Track>
    <SliderPrimitive.Thumb aria-label={label} aria-labelledby={labelledBy} aria-valuetext={valueText} className="block size-[1.125rem] rounded-full border-4 border-surface bg-foreground ring-1 ring-border-strong transition-transform active:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50" />
  </SliderPrimitive.Root>
));
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
