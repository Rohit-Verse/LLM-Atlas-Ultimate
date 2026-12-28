"use client";

import * as React from "react";
import { canWarm, lineNow, whenIdle } from "@/lib/nav/warm";

/**
 * Fetches parts of a page that are not in sight yet, one after another, once the
 * page has come to rest: so it opens light, and they still open at once.
 * `parts` is the same list each time.
 */
export function useLoadedSoon(parts: readonly (() => Promise<unknown>)[]): void {
  React.useEffect(() => {
    if (!canWarm(lineNow(), true)) return;
    let cancel = () => {};
    let gone = false;
    const from = (i: number) => {
      if (gone || i >= parts.length) return;
      // One that does not come is fetched again when it is opened.
      cancel = whenIdle(() => void parts[i]().catch(() => {}).then(() => from(i + 1)));
    };
    const t = setTimeout(() => from(0), 1_200);
    return () => {
      gone = true;
      clearTimeout(t);
      cancel();
    };
  }, [parts]);
}
