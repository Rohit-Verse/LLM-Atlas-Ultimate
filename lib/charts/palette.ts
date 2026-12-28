"use client";

import * as React from "react";

/**
 * Chart colour.
 *
 * Four series colours for things with no order among them, checked for people
 * who see red and green alike in both themes. The elevation ramp that used to
 * serve for this is an ordered scale, and its neighbours are too close.
 *
 * Two ways to consume this:
 *
 *   • `SERIES` / `CHART_INK` are CSS-variable strings. recharts passes
 *     `fill` and `stroke` straight through to SVG attributes, so a `var()`
 *     resolves there and follows the theme with no re-render. Prefer these.
 *   • `useChartColors()` returns resolved hex, for the handful of props
 *     recharts parses itself rather than forwarding — tooltip `contentStyle`,
 *     axis `tick.fill`, `CartesianGrid stroke` — plus canvas and Monaco.
 */

/** Always used from the first on. A fifth series is a second chart. */
export const SERIES = [
  "rgb(var(--chart-1))",
  "rgb(var(--chart-2))",
  "rgb(var(--chart-3))",
  "rgb(var(--chart-4))",
] as const;

/** The colour of a series, by its place in a fixed order, not by its rank. */
export function seriesAt(index: number): string {
  return SERIES[index % SERIES.length];
}

/** Non-data chart furniture. */
export const CHART_INK = {
  grid: "rgb(var(--border))",
  axis: "rgb(var(--muted-foreground))",
  cursor: "rgb(var(--border-strong))",
  surface: "rgb(var(--popover))",
  border: "rgb(var(--border-strong))",
  text: "rgb(var(--foreground))",
  action: "rgb(var(--action))",
  accent: "rgb(var(--accent))",
} as const;

type Resolved = Record<keyof typeof CHART_INK, string> & { series: string[] };

const SSR: Resolved = {
  grid: "#1B343D",
  axis: "#96AEB1",
  cursor: "#2C4C57",
  surface: "#132930",
  border: "#2C4C57",
  text: "#EFF5F3",
  action: "#F07C38",
  accent: "#5CC4BC",
  series: ["#2FA8A2", "#D9822F", "#7497EE", "#D2709F"],
};

function readVar(cs: CSSStyleDeclaration, name: string, fallback: string) {
  const parts = cs.getPropertyValue(name).trim().split(/[\s,]+/).map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return fallback;
  return `#${parts
    .slice(0, 3)
    .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * Resolved hex for the current theme, re-read when the theme class flips.
 *
 * The `MutationObserver` matters: `lib/theme.ts` swaps a class on `<html>`
 * rather than remounting, so without it a chart keeps its old colours until
 * something else happens to re-render it.
 */
export function useChartColors(): Resolved {
  const [colors, setColors] = React.useState<Resolved>(SSR);

  React.useEffect(() => {
    const el = document.documentElement;
    const read = () => {
      const cs = getComputedStyle(el);
      setColors({
        grid: readVar(cs, "--border", SSR.grid),
        axis: readVar(cs, "--muted-foreground", SSR.axis),
        cursor: readVar(cs, "--border-strong", SSR.cursor),
        surface: readVar(cs, "--popover", SSR.surface),
        border: readVar(cs, "--border-strong", SSR.border),
        text: readVar(cs, "--foreground", SSR.text),
        action: readVar(cs, "--action", SSR.action),
        accent: readVar(cs, "--accent", SSR.accent),
        series: SSR.series.map((fb, i) => readVar(cs, `--chart-${i + 1}`, fb)),
      });
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  return colors;
}
