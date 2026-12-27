"use client";

import * as React from "react";
import { ChangesPane, type ChangesScope } from "@/components/changes/changes-pane";
import type { FileChange } from "@/lib/changes/view";
import { netChanges } from "@/lib/code/engine/review";
import { gitState, sinceCommit } from "@/lib/code/git";
import { sinceOrigin } from "@/lib/code/project/origin";
import { useCodeStore } from "@/lib/store/code-store";
import type { PointedAt } from "@/lib/workbench/context";

/** Against the file as it is now, whoever changed it last. What is back where it began is no change. */
const asTheyAre = async (files: readonly FileChange[]): Promise<FileChange[]> => {
  const now = await Promise.all(files.map(async (f) => ({ path: f.path, before: f.before, after: await useCodeStore.getState().readCurrent(f.path) })));
  return now.filter((f) => f.before !== f.after);
};

/** Whether the open folder is a repository that commits can be made in. */
export function useRepository(): boolean {
  const local = useCodeStore((s) => (s.status === "ready" ? s.project?.local?.root : undefined));
  const [has, setHas] = React.useState(false);
  React.useEffect(() => {
    const git = local ? useCodeStore.getState().git() : null;
    let live = true;
    void (git ? gitState(git).catch(() => null) : Promise.resolve(null)).then((s) => live && setHas(!!s));
    return () => {
      live = false;
    };
  }, [local]);
  return has;
}

export function CodeChangesPane({ onPoint, onShowFile, onPublish, onCommit }: { onPoint: (what: PointedAt) => void; onShowFile: (path: string) => void; onPublish: () => void; onCommit: () => void }) {
  const changes = useCodeStore((s) => s.changes);
  const running = useCodeStore((s) => s.running);
  const since = useCodeStore((s) => s.trace.findLast((e) => e.kind === "user")?.ts ?? 0);
  const github = useCodeStore((s) => s.project?.github);
  const repository = useRepository();

  const scopes = React.useMemo<ChangesScope[]>(
    () => [
      { value: "reply", label: "Last reply", none: "Nothing has changed since your last message.", read: () => asTheyAre(netChanges(changes.filter((c) => c.ts >= since))) },
      { value: "task", label: "Whole task", none: "Nothing to look at. What Atlas and you change in the project shows here.", read: () => asTheyAre(netChanges(changes)) },
      ...(repository
        ? [
            {
              value: "all",
              label: "Everything",
              none: "Nothing differs from the last commit.",
              read: () => {
                const { git, readCurrent } = useCodeStore.getState();
                const run = git();
                return run ? sinceCommit(run, readCurrent) : Promise.resolve([]);
              },
            },
          ]
        : github
          ? [{ value: "all", label: "Everything", none: `Nothing differs from ${github.headBranch ?? github.ref} on GitHub.`, read: async () => sinceOrigin(github, await useCodeStore.getState().originChanges()) }]
          : []),
    ],
    [changes, since, github, repository],
  );

  return (
    <ChangesPane
      scopes={scopes}
      busy={running}
      onPoint={onPoint}
      put={(files) => useCodeStore.getState().putBack(files)}
      onLooked={(paths) => useCodeStore.getState().acceptChanges(paths)}
      onShowFile={onShowFile}
      onCommit={repository ? { label: "Commit", run: onCommit } : github ? { label: "Publish", run: onPublish } : undefined}
    />
  );
}
