"use client";

import * as React from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { CommitField, CommitFiles } from "@/components/code/publish-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { commit, gitState, push, type GitState } from "@/lib/code/git";
import { useCodeStore } from "@/lib/store/code-store";

/**
 * A commit in a folder on the person's own computer, and with it a push if
 * they want one. This window is where they say yes: every file is named, and
 * nothing happens before the button.
 */
export function CommitDialog({ open, onOpenChange, suggested }: { open: boolean; onOpenChange: (open: boolean) => void; suggested: string }) {
  const [state, setState] = React.useState<GitState | null>(null);
  const [left, setLeft] = React.useState<Set<string>>(new Set());
  const [message, setMessage] = React.useState("");
  const [pushToo, setPushToo] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<{ short: string; pushed: boolean } | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setState(null);
    setLeft(new Set());
    setMessage(suggested);
    setPushToo(false);
    setError(null);
    setDone(null);
    const git = useCodeStore.getState().git();
    if (git) void gitState(git).then(setState, (e) => setError((e as Error).message));
    // As it was called when the window opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chosen = state?.files.filter((f) => !left.has(f.path)) ?? [];
  const run = async () => {
    const git = useCodeStore.getState().git();
    if (!git || !state) return;
    setBusy(true);
    setError(null);
    let short = "";
    try {
      await useCodeStore.getState().flushFiles();
      short = await commit(git, chosen.map((f) => f.path), message.trim());
      if (pushToo) await push(git, state.branch);
      setDone({ short, pushed: pushToo });
    } catch (e) {
      // The commit stands when only the push failed.
      if (short) setDone({ short, pushed: false });
      setError(short ? `It was not pushed: ${(e as Error).message}` : (e as Error).message);
    } finally {
      setBusy(false);
      // The list of what is not committed yet is another one now.
      useCodeStore.setState((s) => ({ changes: [...s.changes] }));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{done ? "Committed" : "Commit your changes"}</DialogTitle>
          <DialogDescription>
            {done ? `${done.short} is on ${state?.branch || "this branch"}${done.pushed ? ", here and where it is pushed to" : ", on this computer"}.` : state ? `On the branch ${state.branch || "that is checked out"}, on this computer.` : "Looking at what has changed."}
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <>
            {done.pushed && state?.github && (
              <a className="inline-flex items-center gap-1.5 text-sm underline underline-offset-2" href={`${state.github}/compare/${encodeURIComponent(state.branch)}?expand=1`} target="_blank" rel="noreferrer">
                Open a pull request on GitHub <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
          </>
        ) : (
          state &&
          (state.files.length ? (
            <div className="space-y-4">
              <CommitFiles files={state.files} left={left} onLeft={setLeft} />
              <CommitField id="commit-message" label="What did you change?">
                <Input id="commit-message" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Fix the login redirect" />
              </CommitField>
              {state.remote && state.branch && (
                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input type="checkbox" className="size-4 accent-[rgb(var(--action))]" checked={pushToo} onChange={(e) => setPushToo(e.target.checked)} />
                  Push it to {state.branch}
                  {state.github ? " on GitHub" : ""} as well
                </label>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Everything is committed already.</p>
          ))
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {done || !state?.files.length ? "Close" : "Cancel"}
          </Button>
          {!done && !!state?.files.length && (
            <Button disabled={busy || !chosen.length || !message.trim()} onClick={() => void run()}>
              {busy && <Loader2 className="animate-spin" />}
              {pushToo ? "Commit and push" : "Commit"} {chosen.length} {chosen.length === 1 ? "file" : "files"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
