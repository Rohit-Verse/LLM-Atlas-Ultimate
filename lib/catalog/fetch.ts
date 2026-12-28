import { activeSnapshot, installSnapshot, type CatalogSnapshot } from "./snapshot";

/** Where a version of the model list is. See `app/api/v1/catalog/[version]`. */
export const catalogHref = (version: string): string => `/api/v1/catalog/${encodeURIComponent(version)}`;

let coming: Promise<void> | null = null;
/** It could not be had. The app then goes on with the list in its bundle. */
let failed = false;

/** A line that has stopped must not keep the page from working. */
const LONGEST = 8_000;

async function get(version: string, signal: AbortSignal): Promise<CatalogSnapshot> {
  const res = await fetch(catalogHref(version), { signal });
  if (!res.ok) throw new Error(`The model list did not come (${res.status}).`);
  const snapshot = (await res.json()) as CatalogSnapshot;
  if (!snapshot?.models?.length) throw new Error("The model list is empty.");
  return snapshot;
}

/**
 * What a page has to wait for before its models are there, or null when there is
 * nothing to wait for. Only the first page of a visit ever waits.
 */
export function waitForCatalog(version: string): Promise<void> | null {
  if (failed || activeSnapshot().models.length) return null;
  if (coming) return coming;
  const signal = AbortSignal.timeout(LONGEST);
  coming = get(version, signal)
    .catch(() => get(version, signal))
    .then(
      (snapshot) => void installSnapshot(snapshot),
      () => void (failed = true),
    )
    .finally(() => {
      coming = null;
    });
  return coming;
}
