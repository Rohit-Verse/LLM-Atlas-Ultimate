"use client";

import * as React from "react";
import { useInView, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/utils";

interface CountUpProps {
  value: number;
  duration?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  /** Format with thousands separators. */
  separator?: boolean;
}

// Runs before paint in the browser (so an off-screen reset never shows), and is
// a no-op on the server instead of React 18's useLayoutEffect SSR warning.
const useIsoLayoutEffect =
  typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/** Counts up from 0 to `value` when scrolled into view. */
export function CountUp({
  value,
  duration = 1.6,
  decimals = 0,
  prefix = "",
  suffix = "",
  className,
  separator = true,
}: CountUpProps) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const reduce = useReducedMotion();
  // Render the real figure first, so the server HTML, crawlers and anyone who
  // never scrolls see "97 models", not "0 models". Only a counter that starts
  // off-screen is reset to 0 for the count-up; one already on screen at mount
  // keeps its value rather than flashing to 0 and back.
  const [display, setDisplay] = React.useState(value);
  const armed = React.useRef(false);

  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || reduce) return;
    const r = el.getBoundingClientRect();
    if (r.top >= window.innerHeight || r.bottom <= 0) {
      armed.current = true;
      setDisplay(0);
    }
    // Mount-only: decides once whether there is an entrance to animate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    if (!inView) return;
    if (!armed.current) {
      setDisplay(value);
      return;
    }
    if (reduce) {
      setDisplay(value);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / (duration * 1000));
      // easeOutExpo
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      setDisplay(value * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else setDisplay(value);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [inView, value, duration, reduce]);

  const formatted = React.useMemo(() => {
    const n = display.toFixed(decimals);
    if (!separator) return n;
    const [int, dec] = n.split(".");
    const withSep = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return dec ? `${withSep}.${dec}` : withSep;
  }, [display, decimals, separator]);

  return (
    <span ref={ref} className={cn("tnum tabular-nums", className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
