"use client";

/** The parts every settings screen is made of: a group, a row with its control, and a choice of a few. */

import * as React from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="border-t border-border pt-5 first:border-t-0 first:pt-0">
      <h3 id={id} className="mb-1 text-sm font-medium text-foreground">
        {title}
      </h3>
      <div>{children}</div>
    </section>
  );
}

/** One setting: what it is, what it does, and the control at the end of the line. */
export function Row({ label, note, children, stacked }: { label: string; note?: React.ReactNode; children: React.ReactNode; /** The control needs the width of the window. */ stacked?: boolean }) {
  return (
    <div className={cn("py-3", stacked ? "space-y-2" : "flex items-center justify-between gap-6")}>
      <div className="min-w-0">
        <p className="text-sm text-foreground">{label}</p>
        {note && <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
      </div>
      {children}
    </div>
  );
}

export function SwitchRow({ label, note, on, onChange }: { label: string; note?: React.ReactNode; on: boolean; onChange: () => void }) {
  return (
    // The whole line is the switch: a small target at the far end is easy to miss.
    <label className="block cursor-pointer">
      <Row label={label} note={note}>
        <Switch checked={on} onCheckedChange={onChange} aria-label={label} />
      </Row>
    </label>
  );
}

/** One of a few, all of them in sight. */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + options.length) % options.length;
    onChange(options[next].value);
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => move(e, i)}
            className={cn(
              "min-h-9 rounded-lg border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              on ? "border-foreground/40 bg-surface-2 font-medium text-foreground" : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const FIELD = "w-full rounded-lg border border-border bg-background px-3 text-sm outline-none transition-colors placeholder:text-faint focus:border-border-strong focus-visible:ring-2 focus-visible:ring-ring/40";

/** Words a setting is made of. Kept as they are typed. */
export function TextRow({
  label,
  note,
  value,
  onChange,
  placeholder,
  lines,
  secret,
}: {
  label: string;
  note?: React.ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** More than one line of room. */
  lines?: number;
  /** A key or a password: not to be read over a shoulder. */
  secret?: boolean;
}) {
  const id = React.useId();
  return (
    <div className="space-y-2 py-3">
      <label htmlFor={id} className="block text-sm text-foreground">
        {label}
        {note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>}
      </label>
      {lines ? (
        <textarea id={id} value={value} rows={lines} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={cn(FIELD, "resize-y py-2 leading-relaxed")} />
      ) : (
        <input
          id={id}
          type={secret ? "password" : "text"}
          autoComplete={secret ? "off" : undefined}
          spellCheck={secret ? false : undefined}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={cn(FIELD, "h-9")}
        />
      )}
    </div>
  );
}

/** What a part of the settings is for, in a sentence or two. */
export function Lead({ children }: { children: React.ReactNode }) {
  return <p className="max-w-[60ch] text-sm text-soft">{children}</p>;
}

/** Things one has, one under the other: keys, skills, connectors. */
export function List({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-border border-y border-border empty:hidden">{children}</ul>;
}

/** A thing in a list: its name, what it is, and what can be done with it. */
export function Item({ name, note, children, below, dim }: { name: React.ReactNode; note?: React.ReactNode; /** At the end of the line. */ children?: React.ReactNode; below?: React.ReactNode; dim?: boolean }) {
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <div className={cn("min-w-0 flex-1", dim && "opacity-60")}>
          <p className="truncate text-sm font-medium text-foreground">{name}</p>
          {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">{children}</div>
      </div>
      {below}
    </li>
  );
}

export function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="text-sm text-danger">
      {children}
    </p>
  );
}

/** Before a part has arrived. */
export function Skeletons() {
  return (
    <div role="status" aria-label="Loading" className="space-y-6 pt-3">
      {[70, 45, 60, 50].map((w) => (
        <div key={w} className="flex items-center justify-between gap-6">
          <div className="h-3.5 animate-pulse rounded bg-surface-2" style={{ width: `${w}%` }} />
          <div className="h-5 w-9 animate-pulse rounded-full bg-surface-2" />
        </div>
      ))}
    </div>
  );
}
