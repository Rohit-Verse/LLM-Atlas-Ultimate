"use client";

/** /code/connect: the page the helper's link opens. Connects, and opens the project of its folder. */

import * as React from "react";
import { ConnectComputer } from "@/components/computer/connect";
import { connectFolder } from "@/lib/code/project/connect";
import { projectHref } from "@/lib/code/links";
import { credsFromHash, tellOtherTabs } from "@/lib/computer/pairing";
import type { RunnerCreds } from "@/lib/computer/runner";

export function ConnectFromLink() {
  const [error, setError] = React.useState<string | null>(null);
  const connect = React.useCallback(async (creds: RunnerCreds) => {
    const id = await connectFolder(creds);
    tellOtherTabs(creds);
    window.location.replace(projectHref(id));
  }, []);
  const begun = React.useRef(false);
  React.useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    const creds = credsFromHash(window.location.hash);
    // What is in it must not stay in the history.
    history.replaceState(null, "", window.location.pathname);
    if (creds) connect(creds).catch((e: Error) => setError(e.message));
    else setError("This link is not complete. Start the helper and open the link it prints.");
  }, [connect]);
  return (
    <div className="mx-auto w-full max-w-lg overflow-y-auto px-4 py-16">
      {error === null ? (
        <p role="status" className="atlas-live-text text-sm">
          Connecting to your computer
        </p>
      ) : (
        <>
          <h1 className="font-display text-title">Atlas could not connect</h1>
          <p className="pb-4 pt-2 text-sm text-danger">{error}</p>
          <ConnectComputer onCreds={connect} />
        </>
      )}
    </div>
  );
}
