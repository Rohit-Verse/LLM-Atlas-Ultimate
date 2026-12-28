"use client";

import * as React from "react";
import { TooltipProvider } from "@/components/ui/tooltip";

/**
 * Nothing in here may change its value while a page wakes up. See `lib/theme.ts`
 * for what that does to a page.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delayDuration={150} skipDelayDuration={300}>
      {children}
    </TooltipProvider>
  );
}
