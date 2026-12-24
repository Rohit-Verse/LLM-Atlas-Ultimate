"use client";

import * as React from "react";
import { CircleAlert } from "lucide-react";
import { AtlasBrowser } from "@/components/browser/atlas-browser";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { errorClientScript, storageClientScript } from "@/lib/chat/artifact-bridge";
import { loadTabPayload, tabKey, type ArtifactTabPayload } from "@/lib/chat/artifact-tab";
import { printClientScript } from "@/lib/chat/print";

/**
 * What a chat made, in a browser tab of its own.
 *
 * It runs in the same sandboxed frame as beside the chat. Opened as a `blob:`
 * address it would inherit Atlas's origin, and run what a model wrote with
 * access to the person's stored keys.
 *
 * The files arrive through this browser's storage under the id in the address
 * (`lib/chat/artifact-tab.ts`), which survives a reload of this tab, and a
 * `storage` event brings each new version from the chat.
 */
export function ArtifactPreviewShell() {
  const [payload, setPayload] = React.useState<ArtifactTabPayload | null>(null);
  const [origin, setOrigin] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<string[]>([]);
  const [buildErrors, setBuildErrors] = React.useState<string[]>([]);

  React.useEffect(() => {
    setOrigin(window.location.origin);
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) {
      setError("There is nothing to show at this address. Open it again from its chat.");
      return;
    }
    let storage: Storage;
    try {
      storage = window.localStorage;
    } catch {
      setError("This browser does not let sites store anything, so the page could not be handed over.");
      return;
    }
    const first = loadTabPayload(id, storage);
    if (!first) {
      setError("This is no longer kept in this browser. Open it again from its chat.");
      return;
    }
    setPayload(first);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== tabKey(id) || e.storageArea !== storage) return;
      const next = loadTabPayload(id, storage);
      if (next) setPayload(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Also after a beat: the route's metadata title is applied after hydration
  // and would otherwise win over a title set during it.
  React.useEffect(() => {
    if (!payload) return;
    document.title = payload.title;
    const t = setTimeout(() => (document.title = payload.title), 300);
    return () => clearTimeout(t);
  }, [payload]);

  const project = React.useMemo<ArtifactProject | null>(
    () =>
      payload
        ? {
            files: new Map(payload.files),
            types: new Map(payload.types),
            lang: payload.lang,
            title: payload.title,
            artifactId: payload.artifactId,
          }
        : null,
    [payload],
  );
  const start = React.useMemo(
    () => ({ kind: "project" as const, path: payload?.entry ?? "index.html", hash: "" }),
    [payload?.entry],
  );
  const head =
    (payload?.artifactId ? storageClientScript() : "") + errorClientScript() + printClientScript();
  const all = [...buildErrors, ...errors];

  if (error) {
    return (
      <main className="grid min-h-dvh place-items-center bg-background p-8">
        <p className="max-w-sm text-center text-sm text-muted-foreground">{error}</p>
      </main>
    );
  }
  if (!project || !origin) return <main className="min-h-dvh bg-background" />;

  return (
    <main className="flex h-dvh flex-col bg-background">
      <AtlasBrowser
        alone
        project={project}
        start={start}
        origin={origin}
        head={head}
        onBuild={(r) => setBuildErrors(r.errors)}
        onRuntimeErrors={setErrors}
        className="min-h-0 flex-1"
      />
      {all.length > 0 && (
        <details className="shrink-0 border-t border-border bg-surface px-3 py-2 text-sm text-muted-foreground">
          <summary className="flex cursor-pointer items-center gap-2">
            <CircleAlert className="size-4 text-danger" aria-hidden />
            {all.length === 1 ? "This page has an error." : `This page has ${all.length} errors.`} Its chat can fix {all.length === 1 ? "it" : "them"}.
          </summary>
          <ul className="mt-1.5 space-y-0.5 font-mono text-xs">
            {all.slice(0, 8).map((e) => (
              <li key={e} className="truncate" title={e}>
                {e}
              </li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}
