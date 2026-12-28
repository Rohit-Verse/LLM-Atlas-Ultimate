"use client";

import * as React from "react";
import { relativeTime } from "@/lib/news/format";

const never = () => () => {};

/** How long ago something was. The page can have been built hours before it is seen, so the browser says it anew. */
export function Ago({ iso }: { iso: string }) {
  const here = React.useSyncExternalStore(never, () => true, () => false);
  return (
    <time key={here ? "here" : "built"} suppressHydrationWarning dateTime={iso}>
      {relativeTime(iso)}
    </time>
  );
}
