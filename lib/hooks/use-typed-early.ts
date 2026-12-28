"use client";

import * as React from "react";

const never = () => () => {};

/**
 * Keeps what somebody typed in a box before React had taken over the page.
 * React sets such a box back to the text it knows, which is none: on a slow
 * line that was a sentence. `find` gives the box as it stands in the document.
 */
export function useTypedEarly(find: () => HTMLTextAreaElement | null, value: string, onChange: (v: string) => void): void {
  // False only while a page from the server is taken over.
  const met = React.useSyncExternalStore(never, () => true, () => false);
  const [early] = React.useState(() => (met ? "" : (typeof document === "undefined" ? "" : (find()?.value ?? ""))));
  const now = React.useRef({ value, onChange });
  now.current = { value, onChange };
  React.useEffect(() => {
    if (!early) return;
    // After the page has put back what was kept from the last visit.
    const t = setTimeout(() => {
      const { value, onChange } = now.current;
      if (!value.includes(early)) onChange(value ? `${value.replace(/\s$/, "")} ${early}` : early);
    });
    return () => clearTimeout(t);
  }, [early]);
}
