"use client";

import * as React from "react";

const KEY = "atlas-coi-reload";

/**
 * Whether the page has settled on being cross-origin isolated or not.
 *
 * The headers that isolate `/code` come with a document, so arriving there by a
 * client-side navigation leaves the page without them and WebContainer cannot
 * start. One hard reload picks them up, guarded so that a browser which never
 * isolates goes on without instead of reloading for ever.
 */
export function useIsolation(): boolean {
  const [settled, setSettled] = React.useState(false);
  React.useEffect(() => {
    let reloaded = false;
    try {
      reloaded = !!sessionStorage.getItem(KEY);
      if (crossOriginIsolated) sessionStorage.removeItem(KEY);
      else if (!reloaded) sessionStorage.setItem(KEY, "1");
    } catch {
      // No storage to remember a reload with, so none is tried.
      reloaded = true;
    }
    if (crossOriginIsolated || reloaded) setSettled(true);
    else window.location.reload();
  }, []);
  return settled;
}
