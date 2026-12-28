"use client";

import * as React from "react";
import { AppLink } from "@/components/nav/app-link";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PROVIDERS } from "@/lib/catalog";
import type { CatalogDiffEntry } from "@/lib/catalog/snapshot";
import type { ProviderId } from "@/lib/catalog/types";
import { syncedAgo, useCatalogStatus } from "@/lib/hooks/use-catalog-status";
import { cn } from "@/lib/utils";

/** How fresh the list of models is. Pressed, it says what the last update changed. */
export function SyncPill({ className }: { className?: string }) {
  const status = useCatalogStatus();
  const [open, setOpen] = React.useState(false);
  const base = cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className);

  if (status.loading) return <span className={base}>Checking the list</span>;
  // The list that comes with the app was not updated, so it gets no time.
  if (status.origin === "baseline") return <span className={base}>The list that came with Atlas</span>;

  const added = status.diff.filter((d) => d.kind === "new_model").length;
  const failed = Object.values(status.sources).some((s) => s?.status === "failed");
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn(base, "h-8 rounded-lg px-2 transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60")}>
        <span aria-hidden className={cn("size-1.5 rounded-full", failed ? "bg-amber" : "bg-success")} />
        Updated {syncedAgo(status.syncedAt)}
        {added > 0 && <span className="font-medium text-foreground">{added} new</span>}
      </button>
      {open && <CatalogUpdates onClose={() => setOpen(false)} />}
    </>
  );
}

const KINDS: [CatalogDiffEntry["kind"], string][] = [
  ["new_model", "New"],
  ["price_change", "Price changed"],
  ["deprecation", "Going away"],
];

const WHY: Record<string, string> = {
  delisted: "nobody offers it any more",
  expired: "switched off by its maker",
  replaced: "replaced by a newer one",
  non_chat: "does not chat",
};

function CatalogUpdates({ onClose }: { onClose: () => void }) {
  const status = useCatalogStatus();
  const silent = Object.entries(status.sources).filter(([, s]) => s?.status === "failed").map(([id]) => PROVIDERS[id as ProviderId]?.short ?? id);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] w-[min(36rem,95vw)] max-w-none flex-col gap-0 overflow-hidden p-0">
        <div className="px-5 pb-3 pr-12 pt-5">
          <DialogTitle className="text-base font-semibold">What changed in the list of models</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-muted-foreground">
            Updated {syncedAgo(status.syncedAt)}, and again every {status.intervalHours} hours.
            {silent.length > 0 && ` ${silent.join(" and ")} did not answer, so those models are as they were.`}
          </DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto border-t border-border px-5 py-4">
          {status.diff.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nothing changed in the last update.</p>}
          {KINDS.map(([kind, label]) => {
            const entries = status.diff.filter((d) => d.kind === kind);
            if (!entries.length) return null;
            return (
              <section key={kind}>
                <h3 className="text-sm font-medium">{label}</h3>
                {/* The update writes each change as a sentence. */}
                <ul className="mt-1 divide-y divide-border">
                  {entries.map((d) => (
                    <li key={`${kind}-${d.modelId}`} className="py-2 text-sm text-soft">
                      {d.detail}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {status.retired.length > 0 && (
            <section>
              <h3 className="text-sm font-medium">No longer in Atlas</h3>
              <ul className="mt-1 divide-y divide-border">
                {status.retired.map((r) => (
                  <li key={r.id} className="py-2 text-sm text-muted-foreground">
                    <span className="text-soft">{r.name}</span>, {WHY[r.reason] ?? "no longer offered"}
                    {r.replacedBy && `: ${r.replacedBy}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <p className="border-t border-border px-5 py-3 text-sm">
          <AppLink href="/models" className="font-medium underline underline-offset-4">
            See all models
          </AppLink>
        </p>
      </DialogContent>
    </Dialog>
  );
}
