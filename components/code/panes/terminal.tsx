"use client";

import * as React from "react";
import { Eraser, RotateCw } from "lucide-react";
import { XtermTerminal } from "@/components/code/xterm-terminal";
import { IconButton } from "@/components/ui/icon-button";
import { atlasBus, shellBus } from "@/lib/code/terminal-bus";
import { useCodeStore } from "@/lib/store/code-store";
import { cn } from "@/lib/utils";

const SCREENS = [
  { id: "shell", label: "Your terminal", bus: shellBus },
  { id: "atlas", label: "What Atlas ran", bus: atlasBus },
] as const;

/** A shell in the project's folder, and beside it the commands Atlas ran there. */
export function TerminalPane({ shown }: { shown: boolean }) {
  const shellState = useCodeStore((s) => s.shellState);
  const [on, setOn] = React.useState<(typeof SCREENS)[number]["id"]>("shell");
  // Made when first looked at, then kept.
  const [atlasSeen, setAtlasSeen] = React.useState(false);
  return (
    <div className="flex h-full flex-col bg-code">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <div role="tablist" aria-label="Terminals" className="flex min-w-0 gap-1">
          {SCREENS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              id={`terminal-tab-${s.id}`}
              aria-selected={on === s.id}
              aria-controls={`terminal-${s.id}`}
              onClick={() => {
                setOn(s.id);
                if (s.id === "atlas") setAtlasSeen(true);
              }}
              className={cn(
                "h-7 truncate rounded-md px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                on === s.id ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
        <span className="ml-auto flex gap-0.5">
          <IconButton label="Clear" onClick={() => SCREENS.find((s) => s.id === on)!.bus.clear()}>
            <Eraser />
          </IconButton>
          {on === "shell" && shellState !== "unavailable" && (
            <IconButton label="Restart the shell" onClick={() => void useCodeStore.getState().restartShell()}>
              <RotateCw />
            </IconButton>
          )}
        </span>
      </div>
      {SCREENS.map((s) => (
        <div
          key={s.id}
          role="tabpanel"
          id={`terminal-${s.id}`}
          aria-labelledby={`terminal-tab-${s.id}`}
          className={cn("min-h-0 flex-1", on !== s.id && "hidden")}
        >
          {(s.id === "shell" || atlasSeen) && (
            <XtermTerminal bus={s.bus} shell={s.id === "shell"} label={s.label} visible={shown && on === s.id} />
          )}
        </div>
      ))}
    </div>
  );
}
