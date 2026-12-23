"use client";

import { Eraser, RotateCw } from "lucide-react";
import { XtermTerminal } from "@/components/code/xterm-terminal";
import { IconButton } from "@/components/ui/icon-button";
import { useCodeStore } from "@/lib/store/code-store";

/** A shell in the project's folder. */
export function TerminalPane({ shown }: { shown: boolean }) {
  const shellState = useCodeStore((s) => s.shellState);
  return (
    <div className="group/term relative h-full bg-code">
      <XtermTerminal visible={shown} />
      <div className="absolute right-2 top-1.5 flex gap-0.5 rounded-lg bg-code/90 opacity-0 transition-opacity focus-within:opacity-100 group-hover/term:opacity-100">
        <IconButton label="Clear" onClick={() => useCodeStore.getState().clearTerminal()}>
          <Eraser />
        </IconButton>
        {shellState !== "unavailable" && (
          <IconButton label="Restart the shell" onClick={() => void useCodeStore.getState().restartShell()}>
            <RotateCw />
          </IconButton>
        )}
      </div>
    </div>
  );
}
