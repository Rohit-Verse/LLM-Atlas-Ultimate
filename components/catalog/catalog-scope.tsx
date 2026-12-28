"use client";

import * as React from "react";
import { Content } from "@/components/page/root";
import { announce } from "@/lib/atlas-events";
import { waitForCatalog } from "@/lib/catalog/fetch";
import { useAwake } from "@/lib/early";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";

/**
 * Nothing below this is drawn before the model list is there.
 *
 * On the server the layout has put it there already. The browser fetches it once
 * by its version, and keeps it. It used to be written into every page: 340 kB to
 * read again with each step from one page to the next.
 *
 * Waiting costs nobody anything to look at: the page the server wrote stays in
 * sight, and React takes it over once the list has come, which is when both see
 * the same models. What is typed or pressed until then is done afterwards, see
 * `lib/early.ts`. The menu does not wait: `app/(workspace)/loading.tsx` stands
 * between them. Between pages there is nothing to wait for.
 */
export function CatalogScope({ version, children }: { version: string; children: React.ReactNode }) {
  const wait = typeof window === "undefined" ? null : waitForCatalog(version);
  // React waits for what is thrown at it, in version 18 (the tests) as in 19 (Next).
  if (wait) throw wait;
  useAnnounceCatalogUpdate();
  useAwake();
  return (
    <div data-early className="contents">
      <Content>{children}</Content>
    </div>
  );
}

/** Tell assistive tech when the catalog changes under the user. */
function useAnnounceCatalogUpdate(): void {
  const snapshot = useCatalogSnapshot();
  const announced = React.useRef(snapshot.version);

  React.useEffect(() => {
    if (announced.current === snapshot.version) return;
    announced.current = snapshot.version;

    const added = snapshot.diff.filter((d) => d.kind === "new_model").length;
    announce(
      added > 0
        ? `Model catalog updated: ${snapshot.stats.models} models, ${added} new.`
        : `Model catalog updated: ${snapshot.stats.models} models.`,
    );
  }, [snapshot]);
}
