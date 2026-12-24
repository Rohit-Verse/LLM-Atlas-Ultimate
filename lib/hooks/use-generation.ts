"use client";

import * as React from "react";

/** Counts the different values this has been given, one after another. A key for what has to start over with each. */
export function useGeneration(value: unknown): number {
  const [seen, setSeen] = React.useState({ value, count: 0 });
  if (Object.is(seen.value, value)) return seen.count;
  const next = { value, count: seen.count + 1 };
  setSeen(next);
  return next.count;
}
