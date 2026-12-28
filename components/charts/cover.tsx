import * as React from "react";
import { coverPaths } from "@/lib/charts/contours";
import { cn } from "@/lib/utils";

/** A landscape drawn from a name: always the same one, so it can be recognised. */
export function Cover({ name, width = 360, height = 112, className }: { name: string; width?: number; height?: number; className?: string }) {
  const lines = React.useMemo(() => coverPaths(name, width, height), [name, width, height]);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className={cn("block w-full bg-surface-2 text-muted-foreground", className)}
      style={{ height }}
    >
      {lines.map((d, n) => (
        <path
          key={n}
          d={d}
          fill="none"
          strokeWidth={1.25}
          stroke={`rgb(var(--elev-${Math.min(4, Math.floor((n / Math.max(1, lines.length - 1)) * 3.99) + 1)}))`}
          opacity={0.42 + (n / lines.length) * 0.5}
        />
      ))}
    </svg>
  );
}
