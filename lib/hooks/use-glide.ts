"use client";

import * as React from "react";
import { useIsomorphicLayoutEffect } from "@/lib/hooks/use-media-query";
import { EASE_CSS, wantsCalm } from "@/lib/motion";

/**
 * A list whose rows slide to their new places when their order changes, so one
 * can see what moved. Give each row a `data-key`; `order` is anything that
 * changes when the order does. A row that was not there fades in.
 */
export function useGlide<T extends HTMLElement>(order: string): React.RefObject<T> {
  const list = React.useRef<T>(null);
  const places = React.useRef<Map<string, number> | null>(null);

  useIsomorphicLayoutEffect(() => {
    if (!list.current) return;
    const before = places.current;
    const now = new Map<string, number>();
    const rows = [...list.current.children].filter((r): r is HTMLElement => r instanceof HTMLElement && !!r.dataset.key);
    for (const row of rows) now.set(row.dataset.key!, row.offsetTop);
    places.current = now;
    if (!before || wantsCalm()) return;
    for (const row of rows) {
      if (typeof row.animate !== "function") return;
      const was = before.get(row.dataset.key!);
      if (was === undefined) row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
      else if (Math.abs(was - row.offsetTop) > 1)
        row.animate([{ transform: `translateY(${was - row.offsetTop}px)` }, { transform: "none" }], { duration: 280, easing: EASE_CSS });
    }
  }, [order]);

  return list;
}
