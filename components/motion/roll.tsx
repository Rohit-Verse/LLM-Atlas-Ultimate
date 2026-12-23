"use client";

import * as React from "react";
import { useIsomorphicLayoutEffect } from "@/lib/hooks/use-media-query";
import { wantsCalm } from "@/lib/motion";
import { cn } from "@/lib/utils";

const MS = 260;

/** A number that runs to its new value when it changes. It starts where it is, not at nought. */
export function Roll({
  value,
  format = String,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const shown = React.useRef(value);
  const write = React.useRef(format);
  write.current = format;

  useIsomorphicLayoutEffect(() => {
    const from = shown.current;
    // React keeps hold of this text node, so its value is changed, not the node.
    const text = ref.current?.firstChild;
    if (!text || from === value || wantsCalm()) {
      shown.current = value;
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / MS));
      shown.current = p === 1 ? value : from + (value - from) * (1 - (1 - p) ** 3);
      text.nodeValue = write.current(shown.current);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    step(start);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span ref={ref} className={cn("tnum", className)}>
      {format(value)}
    </span>
  );
}
