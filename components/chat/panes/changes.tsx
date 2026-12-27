"use client";

import * as React from "react";
import { ChangesPane, type ChangesScope } from "@/components/changes/changes-pane";
import { newestOf, type MadeFile } from "@/components/chat/hooks/use-chat-files";
import type { FileChange } from "@/lib/changes/view";
import type { PointedAt } from "@/lib/workbench/context";

/** What one reply changed: each file as it was before the reply, and as it is now. */
export function changedBy(files: readonly MadeFile[], messageId: string | undefined): FileChange[] {
  if (!messageId) return [];
  return files.flatMap((f) => {
    const here = f.versions.filter((v) => !v.elsewhere);
    const at = here.findIndex((v) => v.messageId === messageId);
    if (at < 0) return [];
    const before = at ? here[at - 1].code : null;
    const after = newestOf(f).code;
    return before === after ? [] : [{ path: f.path, before, after }];
  });
}

export function ChatChangesPane({
  files,
  maker,
  busy,
  onPoint,
  onKeep,
  onRemove,
  onShowFile,
}: {
  files: MadeFile[];
  /** The newest reply that made something. */
  maker: string | undefined;
  busy: boolean;
  onPoint: (what: PointedAt) => void;
  onKeep: (path: string, code: string) => Promise<void>;
  onRemove: (path: string) => Promise<void>;
  onShowFile: (path: string) => void;
}) {
  const scopes = React.useMemo<ChangesScope[]>(
    () => [
      { value: "reply", label: "Last reply", none: "The last reply changed no files.", read: async () => changedBy(files, maker) },
      { value: "chat", label: "Whole chat", none: "This chat has made no files yet. When it does, you can go through them here.", read: async () => files.map((f) => ({ path: f.path, before: null, after: newestOf(f).code })) },
    ],
    [files, maker],
  );
  return (
    <ChangesPane
      scopes={scopes}
      busy={busy}
      onPoint={onPoint}
      put={async (list) => {
        for (const { path, to } of list) await (to === null ? onRemove(path) : onKeep(path, to));
      }}
      onShowFile={onShowFile}
    />
  );
}
