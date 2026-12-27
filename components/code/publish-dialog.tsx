"use client";

import * as React from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { CommitField, CommitFiles } from "@/components/code/publish-parts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useKeysStore } from "@/lib/store/keys-store";
import { useCodeStore } from "@/lib/store/code-store";
import { usePanels } from "@/lib/store/panels-store";
import {
  branchNameProblem,
  suggestBranchName,
  type FileChange,
  type PushRequest,
  type PushResult,
} from "@/lib/github/push";

/**
 * Publish the workspace's changes to the GitHub repository it was imported
 * from: a new branch (or the branch this workspace published to before), one
 * commit, and optionally a pull request.
 *
 * This dialog is the approval. Every file that will be written is listed with
 * a checkbox, the repository and branch are spelled out, and nothing is sent
 * until the Publish button is pressed. It never writes to the imported branch.
 */
export function PublishDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const origin = useCodeStore((s) => s.project?.github ?? null);
  const running = useCodeStore((s) => s.running);
  const originChanges = useCodeStore((s) => s.originChanges);
  const markPublished = useCodeStore((s) => s.markPublished);
  const githubKey = useKeysStore((s) => s.githubKey);

  const [changes, setChanges] = React.useState<FileChange[] | null>(null);
  const [excluded, setExcluded] = React.useState<Set<string>>(new Set());
  const [message, setMessage] = React.useState("");
  const [branch, setBranch] = React.useState("");
  const [branchTouched, setBranchTouched] = React.useState(false);
  const [openPr, setOpenPr] = React.useState(true);
  const [prBody, setPrBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<PushResult | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(null);
    setExcluded(new Set());
    setChanges(null);
    originChanges().then(setChanges);
    if (origin?.headBranch) {
      setBranch(origin.headBranch);
      setBranchTouched(true);
    } else {
      setBranchTouched(false);
    }
  }, [open, originChanges, origin?.headBranch]);

  React.useEffect(() => {
    if (!branchTouched) setBranch(suggestBranchName(message));
  }, [message, branchTouched]);

  if (!origin) return null;

  const selected = (changes ?? []).filter((c) => !excluded.has(c.path));
  const continuing = !!origin.headBranch && branch === origin.headBranch;
  const branchProblem = branchNameProblem(branch) ?? (branch === origin.ref ? `Choose a new branch, not ${origin.ref}.` : null);
  const canPublish = !busy && !running && !!githubKey && selected.length > 0 && !!message.trim() && !branchProblem;

  const publish = async () => {
    setBusy(true);
    setError(null);
    const req: PushRequest = {
      owner: origin.owner,
      repo: origin.repo,
      baseSha: origin.sha,
      baseRef: origin.ref,
      branch,
      continueBranch: continuing,
      message: message.trim(),
      changes: selected,
      pullRequest: openPr && !continuing ? { title: message.trim().split("\n")[0], body: prBody } : undefined,
    };
    try {
      const res = await fetch("/api/v1/github/push", {
        method: "POST",
        headers: { "content-type": "application/json", "x-github-token": githubKey },
        body: JSON.stringify(req),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `Publish failed (HTTP ${res.status}).`);
      const out = data as PushResult;
      await markPublished(out.branch, out.commitSha);
      setResult(out);
      setChanges([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{result ? "Published" : `Publish to ${origin.owner}/${origin.repo}`}</DialogTitle>
          <DialogDescription>
            {result
              ? `${result.commitSha.slice(0, 7)} is on the branch ${result.branch}.`
              : `The files go to ${continuing ? "the branch you published before" : "a new branch"}${openPr && !continuing ? `, with a pull request into ${origin.ref}` : ""}. Nothing is sent before you press Publish.`}
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div role="status" className="flex flex-wrap gap-4 text-sm">
            {result.pullRequestUrl && (
              <a className="inline-flex items-center gap-1.5 underline underline-offset-2" href={result.pullRequestUrl} target="_blank" rel="noreferrer">
                Pull request {result.pullRequestNumber} <ExternalLink className="size-3.5" aria-hidden />
              </a>
            )}
            <a className="inline-flex items-center gap-1.5 underline underline-offset-2" href={result.commitUrl} target="_blank" rel="noreferrer">
              The commit <ExternalLink className="size-3.5" aria-hidden />
            </a>
            {result.pullRequestError && <p className="basis-full text-danger">{result.pullRequestError}</p>}
          </div>
        ) : changes === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Comparing with GitHub
          </p>
        ) : changes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has changed since it was last taken from GitHub or published.</p>
        ) : (
          <div className="space-y-4">
            <CommitFiles files={changes} left={excluded} onLeft={setExcluded} />
            <CommitField id="publish-message" label="What did you change?">
              <Input id="publish-message" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Fix the login redirect" />
            </CommitField>
            <CommitField id="publish-branch" label="Branch" note={branchProblem && message.trim() && <p className="text-xs text-danger">{branchProblem}</p>}>
              <Input
                id="publish-branch"
                value={branch}
                onChange={(e) => {
                  setBranch(e.target.value);
                  setBranchTouched(true);
                }}
              />
            </CommitField>
            {!continuing && (
              <div className="space-y-2">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <input type="checkbox" className="size-4 accent-[rgb(var(--action))]" checked={openPr} onChange={(e) => setOpenPr(e.target.checked)} />
                  Open a pull request into {origin.ref}
                </label>
                {openPr && (
                  <textarea
                    aria-label="What the pull request says"
                    className="h-20 w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm placeholder:text-faint focus-visible:border-action focus-visible:outline-none"
                    placeholder="What changed and why, if you like"
                    value={prBody}
                    onChange={(e) => setPrBody(e.target.value)}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {!result && !githubKey && (
          <p className="text-sm text-muted-foreground">
            Publishing needs a GitHub token that may write to this repository.{" "}
            <button
              type="button"
              className="text-foreground underline underline-offset-2"
              onClick={() => {
                onOpenChange(false);
                usePanels.getState().openSettings("connectors");
              }}
            >
              Add it in Settings
            </button>
          </p>
        )}
        {running && <p className="text-sm text-muted-foreground">Atlas is still working on the files. Wait for it, or stop it first.</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {result ? "Close" : "Cancel"}
          </Button>
          {!result && (
            <Button onClick={publish} disabled={!canPublish}>
              {busy && <Loader2 className="animate-spin" />}
              Publish {selected.length} {selected.length === 1 ? "file" : "files"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
