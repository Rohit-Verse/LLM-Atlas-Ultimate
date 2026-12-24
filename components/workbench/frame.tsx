"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Content } from "@/components/page/root";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useUIStore } from "@/lib/store/ui-store";
import { cn } from "@/lib/utils";

/**
 * The window Chat and Code share: the list on the left, everything else.
 *
 * On a wide screen the list sits beside the work and can be hidden; on a phone
 * it slides over it.
 */
export function Frame({ nav, children }: { nav: React.ReactNode; children: React.ReactNode }) {
  const hidden = useUIStore((s) => s.navHidden);
  const open = useUIStore((s) => s.mobileNavOpen);
  const setOpen = useUIStore((s) => s.setMobileNavOpen);

  // Choosing something in the drawer is what it was opened for.
  const pathname = usePathname();
  React.useEffect(() => setOpen(false), [pathname, setOpen]);

  return (
    <>
      <aside className={cn("hidden w-[17rem] shrink-0 border-r border-border bg-surface/50", !hidden && "lg:block")}>{nav}</aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" hideClose className="w-[min(19rem,86vw)] gap-0 p-0 lg:hidden">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <SheetDescription className="sr-only">Conversations and the rest of Atlas</SheetDescription>
          {nav}
        </SheetContent>
      </Sheet>
      <main className="flex min-w-0 flex-1 flex-col">
        <Content>{children}</Content>
      </main>
    </>
  );
}
