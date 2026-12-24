"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { hostOf } from "@/components/conversation/steps";
import { Collapsible } from "@/components/ui/collapsible";
import type { WebSource } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

/** The numbered pages an answer rests on. */
export function Sources({ sources, note }: { sources: WebSource[]; /** What does not hold up about them. */ note?: string }) {
  const [open, setOpen] = React.useState(false);
  if (!sources.length) return null;
  return (
    <div className="my-1 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group/line flex min-h-9 items-center gap-1.5 rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 sm:min-h-7"
      >
        {sources.length === 1 ? "1 source" : `${sources.length} sources`}
        <ChevronRight aria-hidden className={cn("size-3.5 opacity-60 transition group-hover/line:opacity-100", open && "rotate-90 opacity-100")} />
      </button>
      {note && <p className="text-muted-foreground">{note}</p>}
      <Collapsible open={open}>
        <ol className="py-1">
          {sources.map((s, i) => (
            <li key={s.url + i}>
              <a href={s.url} target="_blank" rel="noreferrer" title={s.snippet || undefined} className="group flex min-h-8 items-center gap-2.5 rounded-lg px-2 transition-colors hover:bg-surface-2">
                <span className="tnum w-5 shrink-0 text-right text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate underline-offset-4 group-hover:underline">{s.title || hostOf(s.url)}</span>
                <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{hostOf(s.url)}</span>
              </a>
            </li>
          ))}
        </ol>
      </Collapsible>
    </div>
  );
}
