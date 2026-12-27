import type { FileChange } from "@/lib/changes/view";
import type { FileChange as OriginChange, RepoOrigin } from "@/lib/github/push";
import { useKeysStore } from "@/lib/store/keys-store";

/** What a file says at one commit never changes, so it is asked for once. */
const known = new Map<string, Promise<string | null>>();

async function atCommit({ owner, repo, sha }: RepoOrigin, path: string): Promise<string | null> {
  const token = useKeysStore.getState().githubKey;
  const res = await fetch("/api/v1/github", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "x-github-token": token } : {}) },
    body: JSON.stringify({ repo: `${owner}/${repo}`, ref: sha, path }),
  });
  const said = (await res.json().catch(() => ({}))) as { file?: { text: string; truncated: boolean }; error?: string };
  if (said.file?.truncated) return null;
  if (!said.file) throw new Error(said.error ?? "GitHub did not answer.");
  return said.file.text;
}

/** The files that differ from GitHub, with what they were there. One that is too long to be read from there is left out. */
export async function sinceOrigin(origin: RepoOrigin, changes: readonly OriginChange[]): Promise<FileChange[]> {
  const out = await Promise.all(
    changes.map(async ({ path, kind, content }) => {
      if (kind === "added") return { path, before: null, after: content };
      const key = `${origin.owner}/${origin.repo}@${origin.sha}:${path}`;
      if (!known.has(key)) known.set(key, atCommit(origin, path));
      const before = await known.get(key)!.catch((e) => {
        known.delete(key);
        throw e;
      });
      return before === null ? null : { path, before, after: content };
    }),
  );
  return out.filter((c) => c !== null);
}
