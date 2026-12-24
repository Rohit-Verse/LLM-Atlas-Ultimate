"use client";

import * as React from "react";
import { inlineRuntimeScripts, needsInlineRuntime, runtimeFilesIn } from "@/lib/chat/artifact-runtime-inline";
import { loadRuntimeFiles } from "@/lib/chat/artifact-runtime-load";

/**
 * An artifact document with its runtime spliced in, when the origin requires it.
 *
 * On a public origin this returns its input unchanged and never touches the
 * network — production keeps the `<script src>` path exactly as it is. On a
 * private origin (localhost, a LAN IP, `*.local`) the opaque-origin frame cannot
 * fetch anything from Atlas at all, so the parent reads the files and hands them
 * over as inline script bodies. See `lib/chat/artifact-runtime-inline.ts` for why.
 *
 * Returns **null while the runtime is still being read** on a private origin.
 * Rendering the linked document in the meantime looked harmless and was not:
 * on a private origin its runtime tags always fail, so every artifact flashed
 * unstyled and recorded "Could not load atlas-shims.js" errors that stayed in
 * the error strip after the inlined version had loaded fine. If the read fails,
 * the linked document is returned, so the failure is still reported.
 */
export function useInlinedRuntime(doc: string, origin: string): string | null {
  const enabled = needsInlineRuntime(origin);
  const files = React.useMemo(
    () => (enabled && doc ? runtimeFilesIn(doc) : []),
    [enabled, doc],
  );
  // Joined, so the effect keys on *which* files rather than on a fresh array
  // identity every render.
  const key = files.join(",");
  const [state, setState] = React.useState<{
    key: string;
    sources: ReadonlyMap<string, string>;
    settled: boolean;
  }>({ key: "", sources: new Map(), settled: false });

  React.useEffect(() => {
    if (!key) return;
    let alive = true;
    void loadRuntimeFiles(origin, key.split(",")).then((sources) => alive && setState({ key, sources, settled: true }));
    return () => {
      alive = false;
    };
  }, [key, origin]);

  return React.useMemo(() => {
    if (!enabled || !doc || !key) return doc;
    // Still reading this document's runtime: hold the frame back.
    if (state.key !== key || !state.settled) return null;
    return inlineRuntimeScripts(doc, state.sources);
  }, [enabled, doc, key, state]);
}
