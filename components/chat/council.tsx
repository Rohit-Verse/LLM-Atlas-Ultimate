"use client";

/** What each model of a council said, above the answer that was written from it. One line for each, which opens. */

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { getModelById } from "@/lib/catalog";
import type { CouncilAnswer } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

function state(a: CouncilAnswer): string {
  const n = words(a.text);
  if (a.state === "failed") return "Did not answer";
  if (a.state === "writing") return n ? `Writing, ${n.toLocaleString("en-US")} words` : "Thinking";
  return `${n.toLocaleString("en-US")} words`;
}

export function Council({ answers, live }: { answers: CouncilAnswer[]; /** They are still being asked, or their answers put together. */ live: boolean }) {
  const [open, setOpen] = React.useState<string | null>(null);
  const said = answers.filter((a) => a.state === "done").length;
  const all = answers.every((a) => a.state !== "writing");
  return (
    <section aria-label="What each model said" className="mb-4 mt-1">
      <p className="mb-1.5 text-sm text-muted-foreground">
        <span className={cn(live && "atlas-live-text")}>{!all ? `Asking ${answers.length} models` : live ? `Writing one answer from ${said}` : said > 1 ? `From the answers of ${said} models` : "Too few models answered for a council"}</span>
      </p>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {answers.map((a) => {
          const shown = open === a.model;
          const can = !!a.text.trim();
          return (
            <li key={a.model}>
              <button
                type="button"
                disabled={!can}
                aria-expanded={shown}
                onClick={() => setOpen(shown ? null : a.model)}
                className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-sm transition-colors enabled:hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
              >
                <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", shown && "rotate-90", !can && "opacity-0")} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{getModelById(a.model)?.name ?? a.model}</span>
                <span className={cn("tnum shrink-0 text-muted-foreground", a.state === "writing" && "atlas-live-text")}>{state(a)}</span>
              </button>
              {shown && (
                <div className="prose-atlas max-h-[60vh] overflow-y-auto border-t border-border px-4 py-3 text-sm">
                  <Markdown>{a.text}</Markdown>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
