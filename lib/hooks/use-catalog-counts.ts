"use client";

import * as React from "react";
import { catalogCounts, type CatalogCounts } from "@/lib/catalog/stats";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { useRouteEnv } from "@/lib/hooks/use-route-env";

/**
 * The numbers every page shows, so no two pages disagree.
 *
 * `free` is null until it is known which keys this server and this person have:
 * a guess would be a promise the server may not keep.
 */
export function useCatalogCounts(): Omit<CatalogCounts, "free"> & { free: number | null } {
  const snapshot = useCatalogSnapshot();
  const env = useRouteEnv();
  return React.useMemo(
    () => (env ? catalogCounts(snapshot, env) : { ...snapshot.stats, free: null }),
    [snapshot, env],
  );
}
