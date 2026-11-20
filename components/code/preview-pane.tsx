"use client";

import * as React from "react";
import { ExternalLink, RotateCw, X } from "lucide-react";
import { useCodeStore } from "@/lib/store/code-store";

/**
 * A dev server running in the workspace, shown in a frame.
 *
 * /code is cross-origin isolated (WebContainer needs it), and an isolated page
 * may only frame documents that opt in. WebContainer's preview addresses do,
 * given `allow="cross-origin-isolated"`. Not `credentialless`: tried, and the
 * frame stays blank, because the preview is served by a service worker that a
 * credentialless frame does not get. "Open in a new tab" is the fallback.
 */
export function PreviewPane({ onClose }: { onClose: () => void }) {
  const servers = useCodeStore((s) => s.servers);
  const previewPort = useCodeStore((s) => s.previewPort);
  const previewUrl = useCodeStore((s) => s.previewUrl);
  const [nonce, setNonce] = React.useState(0);
  const [path, setPath] = React.useState("/");

  if (!previewUrl) {
    return (
      <div className="flex h-full items-center justify-center bg-code px-6 text-center text-sm text-muted-foreground">
        No dev server is running. Start one in the terminal (for example <code className="mx-1">npm run dev</code>) or ask the
        agent to.
      </div>
    );
  }

  const src = new URL(path || "/", previewUrl).toString();

  return (
    <div className="flex h-full flex-col bg-code">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2">
        <label className="sr-only" htmlFor="preview-port">
          Server
        </label>
        <select
          id="preview-port"
          value={previewPort ?? ""}
          onChange={(e) => useCodeStore.getState().setPreviewPort(Number(e.target.value))}
          className="h-7 rounded-md border border-border bg-surface px-1.5 text-xs outline-none focus:border-action/40"
        >
          {servers.map((s) => (
            <option key={s.port} value={s.port}>
              :{s.port}
            </option>
          ))}
        </select>
        <input
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && setNonce((n) => n + 1)}
          aria-label="Path"
          spellCheck={false}
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 font-mono text-xs outline-none focus:border-action/40"
        />
        <PaneButton title="Reload" onClick={() => setNonce((n) => n + 1)}>
          <RotateCw className="size-3.5" />
        </PaneButton>
        <a
          title="Open in a new tab"
          aria-label="Open preview in a new tab"
          href={src}
          target="_blank"
          rel="noreferrer"
          className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
        >
          <ExternalLink className="size-3.5" />
        </a>
        <PaneButton title="Close preview" onClick={onClose}>
          <X className="size-3.5" />
        </PaneButton>
      </div>
      <iframe
        key={`${src}#${nonce}`}
        src={src}
        title="Dev server preview"
        className="min-h-0 flex-1 border-0 bg-white"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
        allow="cross-origin-isolated"
      />
    </div>
  );
}

function PaneButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      aria-label={rest.title}
      className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
    >
      {children}
    </button>
  );
}
