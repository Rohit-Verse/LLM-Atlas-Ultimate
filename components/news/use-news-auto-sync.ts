"use client";

import * as React from "react";

/**
 * Whether there is newer news than what is on the page.
 *
 * Asking is what keeps the server's own collection moving: it looks at its
 * sources again whenever it is asked for something old. So there is no button
 * to refresh. What arrives is offered, never put in place unasked: a page that
 * is being read must not move.
 */

const ASK_MS = 90_000;
/** Coming back to the tab asks at once, though not each time in a row. */
const RETURN_MS = 30_000;
const NUDGE_MS = 10 * 60_000;

export function useNewsAutoSync({ version, onNewer, enabled = true }: { version: string; onNewer: () => void; enabled?: boolean }): { offline: boolean } {
  const [offline, setOffline] = React.useState(false);
  const now = React.useRef({ version, onNewer });
  now.current = { version, onNewer };

  React.useEffect(() => {
    if (!enabled) return;
    let gone = false;
    let asked = 0;
    let nudged = 0;

    const ask = async () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      asked = Date.now();
      try {
        const res = await fetch("/api/v1/news?fields=stats", { cache: "no-store" });
        if (!res.ok || gone) return;
        const said = (await res.json()) as { version?: string; stale?: boolean };
        // Older than the server itself allows: its own round did not happen.
        if (said.stale && Date.now() - nudged > NUDGE_MS) {
          nudged = Date.now();
          void fetch("/api/v1/news/refresh", { method: "POST", headers: { "x-atlas-refresh": "1" }, keepalive: true }).catch(() => {});
        }
        if (!gone && said.version && said.version !== now.current.version) now.current.onNewer();
      } catch {
        /* no connection just now: the next round asks again */
      }
    };
    const back = () => {
      if (Date.now() - asked > RETURN_MS) void ask();
    };
    const line = () => {
      setOffline(!navigator.onLine);
      if (navigator.onLine) back();
    };

    setOffline(!navigator.onLine);
    const timer = setInterval(() => void ask(), ASK_MS);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", line);
    window.addEventListener("offline", line);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", line);
      window.removeEventListener("offline", line);
    };
  }, [enabled]);

  return { offline };
}
