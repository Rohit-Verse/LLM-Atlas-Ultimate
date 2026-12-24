"use client";

import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { useLeaving } from "@/lib/code/leaving";
import { useCodeStore } from "@/lib/store/code-store";

/** Asked before a task that is at work is stopped for another. */
export function LeaveDialog() {
  const go = useLeaving((s) => s.go);
  const close = () => useLeaving.setState({ go: null });
  return (
    <ConfirmDialog
      open={!!go}
      onOpenChange={(o) => !o && close()}
      title="Stop the task that is running?"
      description="Atlas works on one task at a time in this browser. What it has done so far is kept, and you can carry on with it later."
      confirmLabel="Stop and continue"
      onConfirm={() => {
        close();
        void useCodeStore.getState().halt().then(() => go?.());
      }}
    />
  );
}
