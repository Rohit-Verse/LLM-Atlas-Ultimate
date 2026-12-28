"use client";

import * as React from "react";
import { whenIdle } from "@/lib/nav/warm";

/**
 * The home page is built ahead and starts nothing itself. It has this in it
 * when its models or stories have grown old: asking for them starts the round.
 */
export function Wake({ models, news }: { models: boolean; news: boolean }) {
  React.useEffect(
    () =>
      whenIdle(() => {
        for (const list of [models && "catalog", news && "news"]) if (list) void fetch(`/api/v1/${list}?fields=stats`, { cache: "no-store" }).catch(() => {});
      }),
    [models, news],
  );
  return null;
}
