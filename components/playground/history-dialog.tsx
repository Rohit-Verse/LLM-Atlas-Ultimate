"use client";

import * as React from "react";
import { RotateCcw, Star, Trash2 } from "lucide-react";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { getModelById } from "@/lib/catalog";
import type { RunRecord } from "@/lib/playground/types";
import { usePlaygroundStore } from "@/lib/store/playground-store";
import { timeAgo } from "@/lib/utils";

/** Every answer of the Playground, with the setup that made it. */
export function HistoryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const runs = usePlaygroundStore((s) => s.runs);
  const clearRuns = usePlaygroundStore((s) => s.clearRuns);
  const [show, setShow] = React.useState<"all" | "kept">("all");
  const list = show === "kept" ? runs.filter((r) => r.starred) : runs;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Earlier answers</DialogTitle>
          <DialogDescription>Bring one back and its instructions and settings are on the page again.</DialogDescription>
        </DialogHeader>
        {runs.length > 0 && (
          <div className="flex items-center justify-between gap-2">
            <Segmented
              label="Which answers"
              value={show}
              onChange={setShow}
              options={[
                { value: "all", label: "All" },
                { value: "kept", label: "Kept" },
              ]}
            />
            {runs.some((r) => !r.starred) && (
              <Button size="sm" variant="ghost" onClick={() => void clearRuns()}>
                Delete all but the kept
              </Button>
            )}
          </div>
        )}
        {!list.length ? (
          <Empty title={show === "kept" ? "Nothing kept yet" : "No answers yet"}>{show === "kept" ? "The star on an answer keeps it." : "What you run is listed here."}</Empty>
        ) : (
          <ul className="-mx-2 max-h-[55vh] overflow-y-auto px-2">
            {list.map((r) => (
              <Run key={r.id} run={r} onBack={() => onOpenChange(false)} />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Run({ run: r, onBack }: { run: RunRecord; onBack: () => void }) {
  const { toggleStar, setNote, deleteRun, restoreRun } = usePlaygroundStore.getState();
  const [note, setText] = React.useState(r.note ?? "");
  const m = r.metrics;
  return (
    <li className="border-t border-border py-3 first:border-0">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-medium">{getModelById(r.modelId)?.name ?? r.modelId}</span>
        <IconButton label={r.starred ? "Do not keep" : "Keep"} on={r.starred} aria-pressed={r.starred} onClick={() => void toggleStar(r.id)}>
          <Star className={r.starred ? "fill-current" : undefined} />
        </IconButton>
        <IconButton
          label="Bring back this setup"
          onClick={() => {
            restoreRun(r.id);
            onBack();
          }}
        >
          <RotateCcw />
        </IconButton>
        <IconButton label="Delete" onClick={() => void deleteRun(r.id)}>
          <Trash2 />
        </IconButton>
      </div>
      <p className="line-clamp-2 text-sm text-soft">{r.error ?? (r.output || "It wrote nothing.")}</p>
      <p className="tnum mt-1 text-xs text-muted-foreground">
        {[timeAgo(r.createdAt), `temperature ${r.config.params?.temperature ?? "not known"}`, m.totalMs && `${(m.totalMs / 1000).toFixed(1)} s`, m.completionTokens && `${m.completionTokens.toLocaleString("en-US")} tokens`].filter(Boolean).join(", ")}
      </p>
      <Input value={note} onChange={(e) => setText(e.target.value)} onBlur={() => note.trim() !== (r.note ?? "") && void setNote(r.id, note.trim())} aria-label="Note" placeholder="Add a note" className="mt-1.5 h-8 text-sm" />
    </li>
  );
}
