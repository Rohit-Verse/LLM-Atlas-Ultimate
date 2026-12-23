"use client";

import * as React from "react";
import type { Currency } from "@/lib/billing/plans";

/** Indian time zones. `Asia/Calcutta` is the legacy alias some browsers still report. */
const INDIA = new Set(["Asia/Kolkata", "Asia/Calcutta"]);

/**
 * The currency to show prices in first: INR for visitors in India, else the default.
 *
 * Read after mount from the browser's time zone, so the server render (and the
 * static page) always matches the first client render and nothing hydrates
 * differently. Once the visitor picks a currency, their choice wins.
 */
export function useLocalCurrency(fallback: Currency = "USD"): [Currency, (c: Currency) => void] {
  const [currency, setCurrency] = React.useState<Currency>(fallback);
  const chosen = React.useRef(false);

  React.useEffect(() => {
    if (chosen.current) return;
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (INDIA.has(tz)) setCurrency("INR");
    } catch {
      // No Intl time zone support: keep the fallback.
    }
  }, []);

  const choose = React.useCallback((c: Currency) => {
    chosen.current = true;
    setCurrency(c);
  }, []);

  return [currency, choose];
}
