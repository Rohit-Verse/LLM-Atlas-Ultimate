"use client";

/**
 * What the project looks like when it runs.
 *
 * Its server when it has one, or its page, which needs none: that is built from
 * the files and shown in any browser, whether or not commands can run. Anything
 * else has to be started first, and the button for that is here.
 */

import * as React from "react";
import { Play } from "lucide-react";
import { AtlasBrowser } from "@/components/browser/atlas-browser";
import { AtWorkOver } from "@/components/browser/at-work";
import type { ArtifactProject } from "@/components/chat/hooks/use-artifact-doc";
import { Button } from "@/components/ui/button";
import type { BrowserPage } from "@/lib/browser/address";
import { errorClientScript, storageClientScript } from "@/lib/chat/artifact-bridge";
import { fileKind } from "@/lib/chat/file-kinds";
import { howItRuns, type HowItRuns } from "@/lib/code/project/run";
import { useCodeStore } from "@/lib/store/code-store";
import type { PointedAt } from "@/lib/workbench/context";

export function BrowserPane({ onPoint }: { onPoint: (what: PointedAt) => void }) {
  const id = useCodeStore((s) => s.project?.id);
  return (
    <div className="relative h-full">
      <TheirPage onPoint={onPoint} />
      <AtWorkOver owner={id && `code:${id}`} />
    </div>
  );
}

function TheirPage({ onPoint }: { onPoint: (what: PointedAt) => void }) {
  const servers = useCodeStore((s) => s.servers);
  const port = useCodeStore((s) => s.previewPort);
  const local = useCodeStore((s) => !!s.local);
  const files = useProjectFiles();
  const how = React.useMemo(() => (files ? howItRuns(files) : null), [files]);
  const project = useProject(files);
  const entry = how?.kind === "page" ? how.entry : null;
  const start = React.useMemo<BrowserPage | null>(
    () => (port !== null ? { kind: "server", port, path: "/" } : entry ? { kind: "project", path: entry, hash: "" } : null),
    [port, entry],
  );
  const head = React.useMemo(() => storageClientScript() + errorClientScript(), []);
  // Only in the browser: the frame needs the page's own address.
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);

  if (!start) return how && how.kind !== "page" ? <NothingYet how={how} /> : <div className="h-full bg-code" />;
  return (
    <AtlasBrowser
      project={project}
      servers={servers}
      onPort={local ? (n) => useCodeStore.getState().openPort(n) : undefined}
      onStart={how?.kind === "server" ? () => void useCodeStore.getState().startProcess(how.command) : undefined}
      start={start}
      origin={origin}
      head={head}
      onPoint={onPoint}
    />
  );
}

/** The project's text files, read again whenever one changes. */
function useProjectFiles(): Map<string, string> | null {
  const id = useCodeStore((s) => (s.status === "ready" ? s.project?.id : undefined));
  const tick = useCodeStore((s) => s.fsTick);
  const [files, setFiles] = React.useState<Map<string, string> | null>(null);
  React.useEffect(() => setFiles(null), [id]);
  React.useEffect(() => {
    if (!id) return;
    let current = true;
    void useCodeStore
      .getState()
      .readProject()
      .then((f) => current && setFiles(f));
    return () => {
      current = false;
    };
  }, [id, tick]);
  return files;
}

function useProject(files: Map<string, string> | null): ArtifactProject | null {
  const id = useCodeStore((s) => s.project?.id ?? "");
  const title = useCodeStore((s) => s.project?.name ?? "Project");
  return React.useMemo(
    () => files && { files, types: new Map([...files.keys()].map((p) => [p, fileKind(p).kind])), lang: "html", title, artifactId: `code:${id}` },
    [files, title, id],
  );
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
