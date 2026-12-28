"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";

const NOTHING = new URLSearchParams();
// A page that is built ahead is the same for every address, and asking for the
// address while building it would leave the page out of the document.
const useParams: () => { toString: () => string } = typeof window === "undefined" ? () => NOTHING : useSearchParams;
const never = () => () => {};

/**
 * What stands behind the question mark of the address, for pages that are built
 * ahead and come from the nearest server, not from one that reads the address.
 *
 * Empty while React takes over the page as it was built, and the real thing
 * right after. When going there from another page of Atlas it is there at once.
 */
export function useAddress(): URLSearchParams {
  const text = useParams().toString();
  const met = React.useSyncExternalStore(never, () => true, () => false);
  return React.useMemo(() => new URLSearchParams(met ? text : ""), [met, text]);
}

/** Only as it was on arrival: for a page that then writes its own state into the address. */
export function useFirstAddress(): URLSearchParams {
  const now = useAddress();
  const met = React.useSyncExternalStore(never, () => true, () => false);
  const [first, setFirst] = React.useState<URLSearchParams | null>(met ? now : null);
  if (met && !first) setFirst(now);
  return first ?? NOTHING;
}
