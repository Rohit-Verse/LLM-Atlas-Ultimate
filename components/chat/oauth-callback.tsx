"use client";

import * as React from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { OAUTH_CHANNEL, finishSignIn } from "@/lib/mcp/oauth";

/**
 * The end of a connector sign-in.
 *
 * Usually this opens in the popup the Connectors dialog started: it finishes
 * the exchange, tells the dialog over a broadcast channel, and closes itself.
 * When the popup was blocked, the whole tab came here instead, so it goes back
 * to the chat once done.
 */
export function OAuthCallback() {
  const [state, setState] = React.useState<{ kind: "working" } | { kind: "done" } | { kind: "error"; message: string }>(
    { kind: "working" },
  );
  const ran = React.useRef(false);

  React.useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    void finishSignIn(window.location.href).then((r) => {
      const channel = new BroadcastChannel(OAUTH_CHANNEL);
      if ("error" in r) {
        channel.postMessage({ ok: false, error: r.error });
        channel.close();
        setState({ kind: "error", message: r.error });
        return;
      }
      channel.postMessage({ ok: true, connectorId: r.connectorId });
      channel.close();
      setState({ kind: "done" });
      // The code is single-use and already spent; drop it from history.
      window.history.replaceState(null, "", "/oauth/callback");
      setTimeout(() => {
        // A window Atlas opened may be closed by it; a tab that came here itself
        // may not, and goes back. `opener` cannot tell them apart: the page that
        // opened this one is cut off from it.
        window.close();
        setTimeout(() => window.location.replace("/chat"), 300);
      }, 900);
    });
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4 text-foreground">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 text-center shadow-lift">
        {state.kind === "working" && (
          <>
            <Loader2 className="mx-auto mb-3 size-6 animate-spin text-action" aria-hidden />
            <p className="text-sm font-medium">Finishing sign-in…</p>
          </>
        )}
        {state.kind === "done" && (
          <>
            <CheckCircle2 className="mx-auto mb-3 size-6 text-action" aria-hidden />
            <p className="text-sm font-medium">Connector signed in</p>
            <p className="mt-1 text-xs text-muted-foreground">You can close this window.</p>
          </>
        )}
        {state.kind === "error" && (
          <>
            <XCircle className="mx-auto mb-3 size-6 text-danger" aria-hidden />
            <p className="text-sm font-medium">Sign-in did not finish</p>
            <p className="mt-1 text-xs text-muted-foreground">{state.message}</p>
            {/* This window has its own page load, and the sign-in must not stay in its history. */}
            <button type="button" onClick={() => window.location.replace("/chat")} className="mt-4 inline-block text-xs font-medium text-action hover:underline">
              Back to Atlas
            </button>
          </>
        )}
      </div>
    </main>
  );
}
