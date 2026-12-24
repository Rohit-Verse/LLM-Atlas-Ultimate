"use client";

import * as React from "react";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { hasTabPayload, loadTabPayload, samePayload, saveTabPayload, tabIdFor, tabUrl, type ArtifactTabPayload } from "@/lib/chat/artifact-tab";

/**
 * What is on screen in a browser tab of its own, which then follows it.
 *
 * Never a `blob:` address: that inherits Atlas's origin and would run what the
 * model wrote outside its sandbox. The tab is a page of Atlas that holds the
 * same locked-down frame, and gets the files through this browser's storage
 * (`lib/chat/artifact-tab.ts` says why not another way).
 *
 * Returns whether it could be opened. Without room to hand the files over it
 * is not: a tab with nothing in it helps nobody.
 */
export function useOwnTab(project: ArtifactProject | null, entry: string): () => boolean {
  const payload = React.useMemo<ArtifactTabPayload | null>(
    () =>
      project && {
        v: 1,
        id: tabIdFor(project.artifactId ?? entry),
        title: project.title,
        entry,
        files: [...project.files],
        types: [...project.types],
        lang: project.lang,
        artifactId: project.artifactId,
        updatedAt: Date.now(),
      },
    [project, entry],
  );

  React.useEffect(() => {
    if (!payload) return;
    try {
      if (!hasTabPayload(payload.id, localStorage) || samePayload(loadTabPayload(payload.id, localStorage), payload)) return;
      saveTabPayload(payload, localStorage);
    } catch {
      /* no storage here: the tab keeps what it has */
    }
  }, [payload]);

  return React.useCallback(() => {
    if (!payload) return false;
    try {
      if (!saveTabPayload({ ...payload, updatedAt: Date.now() }, localStorage)) return false;
    } catch {
      return false;
    }
    // By name, so the second time it is the same tab and not another one. The
    // way back is cut by hand: `noopener` would make the name useless.
    const tab = window.open(tabUrl(payload.id), `atlas-artifact-${payload.id}`);
    if (tab) tab.opener = null;
    return true;
  }, [payload]);
}
