"use client";

import * as React from "react";
import {
  inlineRuntimeScripts,
  needsInlineRuntime,
  runtimeFilesIn,
  runtimeUrl,
} from "@/lib/chat/artifact-runtime-inline";

/**
 * Module-level so the ~3MB React/Babel set is fetched once per session rather
 * than once per artifact. Keyed by absolute URL, so two origins never share an
 * entry. Promises are cached, not just results, so two artifacts mounting in the
 * same tick issue one request between them.
 *
 * A failure is NOT kept: it is evicted so the next artifact asks again. Caching
 * it pinned every artifact in the session to the broken linked path after one
 * bad moment — a dev server still copying the runtime, a dropped connection.
 */
const cache = new Map<string, Promise<string | null>>();

function load(url: string): Promise<string | null> {
  let hit = cache.get(url);
  if (!hit) {
    hit = fetch(url)
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null)
      .then((code) => {
        if (code == null) cache.delete(url);
        return code;
      });
    cache.set(url, hit);
  }
  return hit;
}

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
    void (async () => {
      const wanted = key.split(",");
      const loaded = await Promise.all(wanted.map((f) => load(runtimeUrl(origin, f))));
      if (!alive) return;
      const next = new Map<string, string>();
      wanted.forEach((f, i) => {
        const code = loaded[i];
        if (code != null) next.set(f, code);
      });
      setState({ key, sources: next, settled: true });
    })();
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
