"use client";

/**
 * What the project looks like when it runs.
 *
 * Three cases. A server in the workspace is framed at its own address. A plain
 * page needs no server: it is built from the files and shown as it is, in any
 * browser, whether or not commands can run. Anything else has to be started
 * first, and the button for that is here.
 */

import * as React from "react";
import { ExternalLink, Play, RotateCw } from "lucide-react";
import { AtlasBrowser } from "@/components/browser/atlas-browser";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { errorClientScript, storageClientScript } from "@/lib/chat/artifact-bridge";
import { kindAndLangForPath } from "@/lib/chat/artifact-extract";
import { howItRuns, type HowItRuns } from "@/lib/code/project/run";
import { useCodeStore } from "@/lib/store/code-store";

export function BrowserPane() {
  const server = useCodeStore((s) => s.previewUrl);
  const files = useProjectFiles(!server);
  const how = React.useMemo(() => (files ? howItRuns(files) : null), [files]);
  if (server) return <ServerPage />;
  if (!files || !how) return <div className="h-full bg-code" />;
  if (how.kind === "page") return <ProjectPage files={files} entry={how.entry} />;
  return <NothingYet how={how} />;
}

/** The project's text files, read again whenever one changes. */
function useProjectFiles(on: boolean): Map<string, string> | null {
  const id = useCodeStore((s) => (s.status === "ready" ? s.project?.id : undefined));
  const tick = useCodeStore((s) => s.fsTick);
  const [files, setFiles] = React.useState<Map<string, string> | null>(null);
  React.useEffect(() => setFiles(null), [id]);
  React.useEffect(() => {
    if (!on || !id) return;
    let current = true;
    void useCodeStore
      .getState()
      .readProject()
      .then((f) => current && setFiles(f));
    return () => {
      current = false;
    };
  }, [on, id, tick]);
  return files;
}

function ProjectPage({ files, entry }: { files: Map<string, string>; entry: string }) {
  const id = useCodeStore((s) => s.project?.id ?? "");
  const name = useCodeStore((s) => s.project?.name ?? "Project");
  const project = React.useMemo<ArtifactProject>(
    () => ({
      files,
      types: new Map([...files.keys()].map((p) => [p, kindAndLangForPath(p).kind])),
      lang: "html",
      title: name,
      streaming: false,
      artifactId: `code:${id}`,
    }),
    [files, name, id],
  );
  const start = React.useMemo(() => ({ kind: "project" as const, path: entry, hash: "" }), [entry]);
  const head = React.useMemo(() => storageClientScript() + errorClientScript(), []);
  // Only in the browser: the frame needs the page's own address.
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);
  return <AtlasBrowser project={project} start={start} origin={origin} head={head} />;
}

function NothingYet({ how }: { how: Exclude<HowItRuns, { kind: "page" }> }) {
  const commands = useCodeStore((s) => s.commands);
  const [starting, setStarting] = React.useState(false);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-code px-6 text-center text-sm text-muted-foreground">
      {how.kind === "server" ? (
        <>
          <p>{commands === "off" ? "This project needs a server, and commands cannot run in this browser." : "This project is not running."}</p>
          {commands !== "off" && (
            <Button
              variant="secondary"
              disabled={starting}
              onClick={() => {
                setStarting(true);
                void useCodeStore
                  .getState()
                  .startProcess(how.command)
                  .catch(() => setStarting(false));
              }}
            >
              <Play /> {starting ? "Starting" : "Start it"}
            </Button>
          )}
        </>
      ) : (
        <p>Pages and servers from this project will show here.</p>
      )}
    </div>
  );
}

/**
 * A dev server running in the workspace, shown in a frame.
 *
 * /code is cross-origin isolated (WebContainer needs it), and an isolated page
 * may only frame documents that opt in. WebContainer's preview addresses do,
 * given `allow="cross-origin-isolated"`. Not `credentialless`: tried, and the
 * frame stays blank, because the preview is served by a service worker that a
 * credentialless frame does not get. "Open in a new tab" is the fallback.
 */
function ServerPage() {
  const servers = useCodeStore((s) => s.servers);
  const port = useCodeStore((s) => s.previewPort);
  const url = useCodeStore((s) => s.previewUrl);
  const [nonce, setNonce] = React.useState(0);
  const [typed, setTyped] = React.useState("/");
  const [path, setPath] = React.useState("/");
  if (!url) return null;
  const src = new URL(path || "/", url).toString();

  return (
    <div className="flex h-full flex-col bg-code">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
        <IconButton label="Reload" onClick={() => setNonce((n) => n + 1)}>
          <RotateCw />
        </IconButton>
        {servers.length > 1 && (
          <select
            aria-label="Server"
            value={port ?? ""}
            onChange={(e) => useCodeStore.getState().setPreviewPort(Number(e.target.value))}
            className="h-8 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-border-strong"
          >
            {servers.map((s) => (
              <option key={s.port} value={s.port}>
                Port {s.port}
              </option>
            ))}
          </select>
        )}
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            setPath(typed);
            setNonce((n) => n + 1);
          }}
          aria-label="Address"
          spellCheck={false}
          className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2.5 text-sm outline-none focus:border-border-strong"
        />
        <a
          aria-label="Open in a new tab"
          title="Open in a new tab"
          href={src}
          target="_blank"
          rel="noreferrer"
          className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
        >
          <ExternalLink className="size-4" />
        </a>
      </div>
      <iframe
        key={`${src}#${nonce}`}
        src={src}
        title="The project, running"
        className="min-h-0 flex-1 border-0 bg-white"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
        allow="cross-origin-isolated"
      />
    </div>
  );
}
