"use client";

import * as React from "react";
import { Broken } from "@/components/page/states";
import { Button } from "@/components/ui/button";

/** Atlas was published again while this page was open, so its files are gone. */
const isOldVersion = (e: Error) => e.name === "ChunkLoadError" || /loading (css )?chunk|dynamically imported module/i.test(e.message);

/** What Next shows in place of a page that threw. */
export function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  React.useEffect(() => console.error(error), [error]);
  const old = isOldVersion(error);
  return (
    <div className="grid min-h-[60vh] flex-1 place-items-center">
      {old ? (
        <Broken title="Atlas has been updated" onRetry={() => window.location.reload()}>
          This page was open while a new version came out. Load it again to carry on. Your work is saved.
        </Broken>
      ) : (
        <Broken
          error={error}
          onRetry={reset}
          actions={
            <Button size="sm" onClick={() => window.location.assign("/chat")}>
              Go to Chat
            </Button>
          }
        />
      )}
    </div>
  );
}
