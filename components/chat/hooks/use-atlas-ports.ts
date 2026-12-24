"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { atlasGraph } from "@/lib/graph/atlas-graph";
import { useRouteEnv } from "@/lib/hooks/use-route-env";
import { navigateTo } from "@/lib/nav/document-routes";
import { cachedNewsCorpus, primeNewsCorpus } from "@/lib/news/client-corpus";
import { latest as latestPromptVersion, usePromptStore } from "@/lib/store/prompt-store";
import type { AtlasToolPorts } from "@/lib/tools/atlas";

/**
 * The ports the Atlas tools read through, as a ref.
 *
 * A ref rather than a value, because the tools read it at call time — which is
 * also the only time the answer matters — and a value that changes when the
 * provider list resolves would otherwise rebuild the send path mid-stream.
 */
export function useAtlasPorts(enabled: boolean): React.MutableRefObject<AtlasToolPorts> {
  const routeEnv = useRouteEnv();
  const router = useRouter();
  const portsRef = React.useRef<AtlasToolPorts>({});
  portsRef.current = React.useMemo(
    () => ({
      graph: () => atlasGraph(),
      news: () => cachedNewsCorpus(),
      routeEnv: routeEnv ?? undefined,
      // Both of these only run after the person said yes: `gatedInChat` covers
      // every write with no switch of its own, which is exactly these two.
      navigate: (href) => navigateTo(href, router.push),
      prompts: {
        // Read when a tool asks, not subscribed to: a changed prompt redraws nothing.
        list: () =>
          usePromptStore.getState().prompts.map((p) => {
            const v = latestPromptVersion(p);
            return { id: p.id, title: p.title, tags: p.tags, body: v.body, version: v.v };
          }),
        save: ({ id, title, body, note, tags }) => {
          const store = usePromptStore.getState();
          const existing = store.prompts.find((p) => p.id === id);
          if (!existing) {
            store.add({ id, title, tags: [...tags], body });
            return { created: true, version: 1 };
          }
          // Append, never overwrite. The Prompt page diffs versions, and a body
          // swapped in place would leave it diffing against something that no
          // longer exists.
          store.saveVersion(id, body, note);
          return { created: false, version: latestPromptVersion(existing).v + 1 };
        },
      },
    }),
    [routeEnv, router],
  );

  // Primed once, and only when the tools that read it are on the table. A news
  // feed that is down costs nothing more than `atlas_news` saying it has no corpus.
  React.useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    void primeNewsCorpus(ctrl.signal);
    return () => ctrl.abort();
  }, [enabled]);

  return portsRef;
}
