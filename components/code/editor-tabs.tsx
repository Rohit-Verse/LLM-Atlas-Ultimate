"use client";

import * as React from "react";
import { X } from "lucide-react";
import { useCodeStore } from "@/lib/store/code-store";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

/** Open files, one tab each. A dot marks unsaved edits; middle-click closes. */
export function EditorTabs({ onActivate }: { onActivate?: () => void }) {
  const tabs = useCodeStore((s) => s.tabs);
  const activePath = useCodeStore((s) => s.activePath);
  const changedMap = useCodeStore((s) => s.changedMap);
  const [confirm, setConfirm] = React.useState<string | null>(null);
  const strip = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activePath]);

  const close = (path: string) => {
    const tab = useCodeStore.getState().tabs.find((t) => t.path === path);
    if (tab && tab.value !== tab.saved) setConfirm(path);
    else useCodeStore.getState().closeTab(path);
  };

  if (!tabs.length) return null;

  return (
    <>
      <div ref={strip} role="tablist" aria-label="Open files" className="flex min-w-0 flex-1 items-end gap-px overflow-x-auto">
        {tabs.map((t) => {
          const active = t.path === activePath;
          const dirty = t.value !== t.saved;
          const name = t.path.split("/").pop();
          const status = changedMap[t.path];
          return (
            <div
              key={t.path}
              role="tab"
              aria-selected={active}
              title={t.path}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  close(t.path);
                }
              }}
              className={cn(
                "group flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border-x border-t px-2.5 text-xs",
                active ? "border-border bg-code text-foreground" : "border-transparent text-muted-foreground hover:bg-surface-2/60",
              )}
              onClick={() => {
                void useCodeStore.getState().openFile(t.path);
                onActivate?.();
              }}
            >
              <span className={cn("font-mono", status === "new" && "text-success", status === "modified" && "text-amber")}>{name}</span>
              <button
                aria-label={dirty ? `Close ${name} (unsaved)` : `Close ${name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  close(t.path);
                }}
                className="relative grid size-4 place-items-center rounded text-muted-foreground hover:bg-surface-3 hover:text-foreground"
              >
                {dirty && <span className="absolute size-2 rounded-full bg-amber group-hover:hidden" />}
                <X className={cn("size-3", dirty && "invisible group-hover:visible", !dirty && !active && "opacity-0 group-hover:opacity-100")} />
              </button>
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(v) => !v && setConfirm(null)}
        title={`Close ${confirm?.split("/").pop() ?? ""} without saving?`}
        description="Your unsaved edits to this file are lost."
        confirmLabel="Close without saving"
        destructive
        onConfirm={() => {
          if (confirm) useCodeStore.getState().closeTab(confirm);
          setConfirm(null);
        }}
      />
    </>
  );
}
