"use client";

import * as React from "react";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

/**
 * Shared chrome for every interactive lesson visualization.
 *
 * One frame keeps ten different widgets reading as one system: same header
 * treatment, same control rail, same caption placement. Widgets supply only
 * their body and their controls.
 */
export function VizFrame({
  label,
  hint,
  controls,
  footer,
  children,
  className,
  bodyClassName,
}: {
  label: string;
  hint?: string;
  controls?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <figure
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-surface",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3.5">
        <span className="text-body font-semibold">{label}</span>
        {hint && (
          <span className="hidden text-sm text-muted-foreground sm:inline">
            {hint}
          </span>
        )}
        {controls && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {controls}
          </div>
        )}
      </div>
      <div className={cn("p-4", bodyClassName)}>{children}</div>
      {footer && (
        <div className="border-t border-border px-4 py-2.5 text-sm text-muted-foreground">
          {footer}
        </div>
      )}
    </figure>
  );
}

/** A labelled range input, styled to match the rest of the viz suite. */
export function VizSlider({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  format,
  accent = "ridge",
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  accent?: "ridge" | "shelf" | "upland";
}) {
  const id = React.useId();
  return (
    <div className="min-w-[9rem] flex-1">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm text-soft">
          {label}
        </label>
        <span
          className={cn(
            "text-sm font-medium tnum",
            accent === "ridge" && "text-chart-1",
            accent === "shelf" && "text-chart-3",
            accent === "upland" && "text-chart-2",
          )}
        >
          {format ? format(value) : value}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-surface-3 accent-[rgb(var(--action))]"
      />
    </div>
  );
}

/** A small segmented control — used where a slider would be overkill. */
export function VizToggle<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return <Segmented label={ariaLabel} value={value} onChange={onChange} options={options} />;
}

/** Compact metric readout used along the bottom of several widgets. */
export function VizStat({
  label,
  value,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  accent?: "ridge" | "shelf" | "upland" | "success" | "danger";
}) {
  return (
    <div className="border-t border-border pt-2">
      <p className="text-xs text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "text-sm font-semibold tnum",
          accent === "ridge" && "text-chart-1",
          accent === "shelf" && "text-chart-3",
          accent === "upland" && "text-chart-2",
          accent === "success" && "text-success",
          accent === "danger" && "text-danger",
        )}
      >
        {value}
      </p>
    </div>
  );
}
