"use client";

import * as React from "react";
import { Check, Copy, HardDrive, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEFAULT_RUNNER_URL, RUNNER_COMMAND, connectFolder, credsFromHash } from "@/lib/code/project/connect";
import { projectHref } from "@/lib/code/project/actions";

/** How to start the runner, with a copy button. */
export function RunnerInstructions() {
  const [copied, setCopied] = React.useState(false);
  return (
    <ol className="list-decimal space-y-1.5 pl-4 text-sm text-muted-foreground">
      <li>
        In a terminal, in the Atlas folder, start the runner for the folder you want to work on:
        <span className="mt-1 flex items-center gap-1.5">
          <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface-2 px-2 py-1 text-xs text-foreground">{RUNNER_COMMAND}</code>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(RUNNER_COMMAND).then(() => setCopied(true));
              setTimeout(() => setCopied(false), 1500);
            }}
            aria-label="Copy the command"
            className="grid size-7 shrink-0 place-items-center rounded-md border border-border hover:bg-surface-2"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
        </span>
        <span className="mt-1 block text-xs">
          Add <code>--read-only</code> to let Atlas look but not change anything, or <code>--no-exec</code> to allow edits but no commands.
        </span>
      </li>
      <li>Open the link it prints, or paste its token below.</li>
    </ol>
  );
}

/** Token (and address) paste form. Opens the project when it connects. */
export function ConnectForm({ onConnected }: { onConnected?: (projectId: string) => void }) {
  const [url, setUrl] = React.useState(DEFAULT_RUNNER_URL);
  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function connect() {
    // A whole printed link pasted into the token box works too.
    const fromLink = token.includes("#") ? credsFromHash(token.slice(token.indexOf("#"))) : null;
    setBusy(true);
    setError(null);
    try {
      const id = await connectFolder(fromLink ?? { url, token });
      if (onConnected) onConnected(id);
      else window.location.assign(projectHref(id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Runner address" className="w-48 font-mono text-xs" />
        <Input
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && token.trim() && void connect()}
          placeholder="Pairing token"
          aria-label="Pairing token"
          type="password"
          autoComplete="off"
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Button variant="primary" disabled={!token.trim() || busy} onClick={() => void connect()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <HardDrive className="size-4" />} Connect
        </Button>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      <p className="text-2xs text-muted-foreground">
        The token stays in this browser tab only. Atlas talks to the runner directly; nothing goes through a server.
      </p>
    </div>
  );
}

export function ConnectFolderDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Work on a folder on this computer</DialogTitle>
          <DialogDescription>
            The Atlas runner gives this browser tab access to one folder, and to commands and git there. It listens on this
            computer only and needs its pairing token.
          </DialogDescription>
        </DialogHeader>
        <RunnerInstructions />
        <ConnectForm />
      </DialogContent>
    </Dialog>
  );
}

/** /code/connect: the page the runner's link opens. Pairs, then opens the project. */
export function ConnectFromLink() {
  const [state, setState] = React.useState<{ error?: string } | null>(null);
  React.useEffect(() => {
    const creds = credsFromHash(window.location.hash);
    // The token must not stay in history.
    history.replaceState(null, "", window.location.pathname);
    if (!creds) {
      setState({ error: "This link has no runner address and token. Start the runner and open the link it prints." });
      return;
    }
    connectFolder(creds)
      .then((id) => window.location.replace(projectHref(id)))
      .catch((e) => setState({ error: (e as Error).message }));
  }, []);
  return (
    <main className="mx-auto w-full max-w-lg px-4 py-16">
      {!state?.error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Connecting to the runner…
        </p>
      ) : (
        <div className="space-y-4">
          <h1 className="text-lg font-semibold">Could not connect</h1>
          <p className="text-sm text-danger">{state.error}</p>
          <RunnerInstructions />
          <ConnectForm />
        </div>
      )}
    </main>
  );
}
