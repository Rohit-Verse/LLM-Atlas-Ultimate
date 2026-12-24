"use client";

import * as React from "react";
import { Snippet } from "@/components/page/snippet";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Toggle } from "@/components/ui/segmented";
import { getModelById } from "@/lib/catalog";
import { toCurl, toPython, toTypeScript } from "@/lib/playground/export-code";
import type { PlaygroundConfig } from "@/lib/playground/types";

/** What the page sends, as code. */
export function ExportDialog({ open, onOpenChange, config }: { open: boolean; onOpenChange: (v: boolean) => void; config: PlaygroundConfig }) {
  const [picked, setPicked] = React.useState("");
  const id = config.models.includes(picked) ? picked : config.models[0];
  const from = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>The same request in code</DialogTitle>
          <DialogDescription>With your instructions, settings and filled blanks. A model that is not free here needs your key in a header.</DialogDescription>
        </DialogHeader>
        {config.models.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {config.models.map((m) => (
              <Toggle key={m} on={m === id} onClick={() => setPicked(m)}>
                {getModelById(m)?.name ?? m}
              </Toggle>
            ))}
          </div>
        )}
        {id && <Snippet code={{ typescript: toTypeScript(config, id, from), python: toPython(config, id, from), curl: toCurl(config, id, from) }} />}
      </DialogContent>
    </Dialog>
  );
}
