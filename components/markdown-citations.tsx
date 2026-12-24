"use client";

import * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { WebSource } from "@/lib/chat/types";

/** The sources an answer may cite, for its `[n]` chips. */
export const CitationContext = React.createContext<readonly WebSource[] | null>(null);

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * One `[n]` in an answer: a small numbered chip that opens its source, and on
 * hover says which source it is before the person decides to leave the page.
 * Plain inline text, so that a comma after it never starts the next line.
 */
export function CitationChip({ n }: { n: number }) {
  const sources = React.useContext(CitationContext);
  const src = sources?.[n - 1];
  if (!src) return <>[{n}]</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          href={src.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Source ${n}: ${src.title}`}
          className="tnum ml-0.5 rounded-md bg-surface-3 px-[0.4rem] py-[0.15rem] align-[0.1em] text-[0.68rem] font-medium leading-none text-muted-foreground no-underline transition-colors hover:bg-action/15 hover:text-action"
        >
          {n}
        </a>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs space-y-0.5 text-left">
        <p className="text-xs font-medium text-foreground">{src.title}</p>
        <p className="text-2xs text-muted-foreground">{hostOf(src.url)}</p>
        {src.snippet && <p className="line-clamp-3 text-2xs text-muted-foreground">{src.snippet}</p>}
      </TooltipContent>
    </Tooltip>
  );
}
