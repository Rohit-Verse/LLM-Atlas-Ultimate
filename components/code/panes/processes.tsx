"use client";

import { Layers } from "lucide-react";
import { Quiet } from "@/components/code/panes/files";
import { Button } from "@/components/ui/button";
import { useCodeStore } from "@/lib/store/code-store";
import { cn, timeAgo } from "@/lib/utils";

/** What goes on by itself: servers and watchers the agent started. */
export function ProcessesPane() {
  const shells = useCodeStore((s) => s.shells);
  if (!shells.length) return <Quiet icon={Layers}>Nothing is running in the background. Servers and watchers show up here.</Quiet>;
  return (
    <ul className="h-full divide-y divide-border overflow-y-auto">
      {[...shells].reverse().map((s) => (
        <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
          <span
            aria-hidden
            className={cn("size-2 shrink-0 rounded-full", s.status === "running" ? "bg-success" : s.exitCode ? "bg-danger" : "bg-surface-3")}
          />
          <span className="min-w-0 flex-1">
            <code className="block truncate text-xs text-foreground/90">{s.command}</code>
            <span className="text-xs text-muted-foreground">
              {s.status === "running" ? `Running, started ${timeAgo(s.startedAt)}` : s.status === "killed" ? "Stopped" : s.exitCode ? `Failed with code ${s.exitCode}` : "Finished"}
            </span>
          </span>
          {s.status === "running" && (
            <Button size="sm" variant="ghost" onClick={() => useCodeStore.getState().killShell(s.id)}>
              Stop
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
