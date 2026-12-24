import { cn } from "@/lib/utils";

export interface LegendItem {
  label: string;
  /** Any CSS colour. */
  color: string;
  /** `none` for a note about the chart as a whole. */
  shape?: "dot" | "ring" | "line" | "none";
}

/** What the marks in a chart stand for. */
export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground", className)}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.shape !== "none" && <span
            aria-hidden
            className={cn("shrink-0", i.shape === "line" ? "h-0.5 w-4 rounded-full" : "size-2.5 rounded-full", i.shape === "ring" && "border-[1.5px]")}
            style={i.shape === "ring" ? { borderColor: i.color } : { backgroundColor: i.color }}
          />}
          {i.label}
        </li>
      ))}
    </ul>
  );
}
