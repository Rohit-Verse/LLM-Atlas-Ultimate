"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { AtlasBrowser } from "@/components/browser/atlas-browser";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { errorClientScript, storageClientScript } from "@/lib/chat/artifact-bridge";
import { loadTabPayload, tabKey, type ArtifactTabPayload } from "@/lib/chat/artifact-tab";
import { printClientScript } from "@/lib/chat/print";

/**
 * Full-page host for the artifact panel's "Open in a new tab".
 *
 * The project still renders inside the same sandboxed, CSP-constrained frame it
 * does in the panel — opening a blob: URL directly would inherit Atlas's origin
 * and run the model's code with full access to the user's stored API keys —
 * but now inside the Atlas browser, so a multi-page site can be clicked
 * through, resized to a phone, reloaded and shown full screen.
 *
 * The project arrives through localStorage under the id in the URL (see
 * `lib/chat/artifact-tab.ts`), which survives a reload of this tab, and a
 * `storage` event brings each new version the model writes in the chat.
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
      setError("No artifact to preview. Open one from the chat's artifact panel.");
      return;
    }
    let storage: Storage;
    try {
      storage = window.localStorage;
    } catch {
      setError("This browser is blocking site storage, so the artifact could not be loaded.");
      return;
    }
    const first = loadTabPayload(id, storage);
    if (!first) {
      setError("This preview has expired. Open it again from the chat's artifact panel.");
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
    const title = `${payload.title} · Atlas`;
    document.title = title;
    const t = setTimeout(() => (document.title = title), 300);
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
            streaming: false,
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
        project={project}
        start={start}
        origin={origin}
        head={head}
        onBuild={(r) => setBuildErrors(r.errors)}
        onRuntimeErrors={setErrors}
        className="min-h-0 flex-1"
      />
      {all.length > 0 && (
        <details className="shrink-0 border-t border-danger/25 bg-danger/10 px-3 py-1.5 text-2xs text-danger">
          <summary className="flex cursor-pointer items-center gap-1.5">
            <AlertTriangle className="size-3.5" />
            {all.length === 1 ? "1 error" : `${all.length} errors`} — fix them from the chat
          </summary>
          <ul className="mt-1 space-y-0.5 font-mono">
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
