"use client";

import * as React from "react";
import { showStageIn, useAtWork } from "@/lib/browser/stage";
import { cn } from "@/lib/utils";


/**
 * The page Atlas is using, while it uses it, laid over the pane it is in.
 *
 * To watch, not to touch: it is Atlas's own copy, and the person's page stays
 * as it is underneath, one press away.
 */
export function AtWorkOver({ owner, shown = true }: { /** The chat, or `code:` and the project. */ owner: string | null | undefined; shown?: boolean }) {
  const work = useAtWork((s) => (owner ? s[owner] : undefined));
  const on = !!work;
  const [away, setAway] = React.useState(false);
  // The next time it is something new to watch.
  React.useEffect(() => {
    if (!on) setAway(false);
  }, [on]);
  const spot = React.useRef<HTMLDivElement>(null);
  const visible = on && shown && !away;
  React.useEffect(() => {
    if (visible && owner && spot.current) return showStageIn(owner, spot.current);
  }, [visible, owner]);

  if (!work) return null;
  return (
    <div className={cn("absolute inset-x-0 z-10 flex flex-col bg-code", away ? "bottom-0" : "inset-y-0")}>
      <p role="status" className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background pl-3 pr-1.5 text-sm">
        <span className="atlas-live-text shrink-0">Atlas is trying it</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{work.step}</span>
        <button
          type="button"
          onClick={() => setAway((a) => !a)}
          className="h-8 shrink-0 rounded-lg px-2 font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {away ? "Watch" : "Show my page"}
        </button>
      </p>
      {!away && <div ref={spot} className="min-h-0 flex-1" />}
    </div>
  );
}
