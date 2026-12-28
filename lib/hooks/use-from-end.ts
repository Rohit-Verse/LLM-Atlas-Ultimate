"use client";

import * as React from "react";

/** Drawn at once: one answer mostly fills the screen. */
const FIRST = 1;
/** More than so many new ones at a time is another list, or one that has just been read. */
const JUMP = 3;

/**
 * From which one on a long list is drawn that is read from its end. The last
 * one is there at once. The older ones follow, each time twice as many, and a
 * key press or a scroll goes first, so a long conversation opens without a freeze.
 */
export function useFromEnd(count: number, key: unknown): number {
  const start = Math.max(0, count - FIRST);
  const [at, setAt] = React.useState({ key, count, from: start });
  let now = at;
  if (at.key !== key || count > at.count + JUMP) now = { key, count, from: start };
  else if (count !== at.count) now = { key, count, from: Math.min(at.from, start) };
  if (now !== at) setAt(now);
  const { from } = now;

  React.useEffect(() => {
    if (!from) return;
    const id = setTimeout(() => React.startTransition(() => setAt((s) => (s.key === key ? { ...s, from: Math.max(0, s.from - (s.count - s.from)) } : s))), 30);
    return () => clearTimeout(id);
  }, [from, key]);
  return from;
}
