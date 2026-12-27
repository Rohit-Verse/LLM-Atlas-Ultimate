/**
 * What a folder on the person's own computer has changed since its last
 * commit, and making the next one. The runner allows a fixed list of git
 * commands (`runner/atlas-runner.mjs`); this only uses those.
 */
import type { FileChange } from "@/lib/changes/view";
import { isTextPath } from "@/lib/code/project/files";

export type Git = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

const MOST_FILES = 300;

export interface GitState {
  branch: string;
  /** Its page on GitHub, when that is where it is pushed to. */
  github?: string;
  /** There is somewhere to push to. */
  remote: boolean;
  files: { path: string; kind: "added" | "modified" | "deleted" }[];
}

/** Null when the folder is not in a repository. */
export async function gitState(git: Git): Promise<GitState | null> {
  const prefix = await git(["rev-parse", "--show-prefix"]);
  if (prefix.code !== 0) return null;
  const at = prefix.stdout.trim();
  const [status, branch, remotes] = await Promise.all([git(["status", "--porcelain=v1", "-z", "-uall", "--no-renames", "--", "."]), git(["branch", "--show-current"]), git(["remote", "-v"])]);
  if (status.code !== 0) return null;
  // Paths are from the top of the repository, and the open folder may be inside it.
  const files = status.stdout
    .split("\0")
    .filter((l) => l.length > 3)
    .map((l) => ({ marks: l.slice(0, 2), path: l.slice(3) }))
    .filter((f) => f.path.startsWith(at) && !f.path.endsWith("/"))
    .map(({ marks, path }) => ({ path: path.slice(at.length), kind: marks.includes("D") ? ("deleted" as const) : /[?A]/.test(marks) ? ("added" as const) : ("modified" as const) }));
  const github = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s/.exec(remotes.stdout)?.[1];
  return { branch: branch.stdout.trim(), remote: /^origin\s/m.test(remotes.stdout), files, ...(github && { github: `https://github.com/${github}` }) };
}

/** Every text file that is not as it was at the last commit. */
export async function sinceCommit(git: Git, read: (path: string) => Promise<string | null>): Promise<FileChange[]> {
  const state = await gitState(git);
  const files = (state?.files ?? []).filter((f) => isTextPath(f.path)).slice(0, MOST_FILES);
  const out: FileChange[] = [];
  for (let i = 0; i < files.length; i += 8) {
    out.push(
      ...(await Promise.all(
        files.slice(i, i + 8).map(async ({ path, kind }) => {
          const [old, after] = await Promise.all([kind === "added" ? null : git(["show", `HEAD:./${path}`]), kind === "deleted" ? null : read(path)]);
          let before = old?.code === 0 ? old.stdout : null;
          // Git keeps one kind of line end and Windows another. That is no change.
          if (before && after?.includes("\r\n") && !before.includes("\r\n")) before = before.replace(/\n/g, "\r\n");
          return { path, before, after };
        }),
      )),
    );
  }
  return out.filter((c) => c.before !== c.after).sort((a, b) => a.path.localeCompare(b.path));
}

const must = async (git: Git, args: string[]) => {
  const r = await git(args);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").slice(-3).join(" ") || `git ${args[0]} did not work`);
  return r.stdout.trim();
};

/** One commit of these files and no others, and its short name. */
export async function commit(git: Git, paths: readonly string[], message: string): Promise<string> {
  await must(git, ["add", "-A", "--", ...paths]);
  await must(git, ["commit", "-m", message, "--", ...paths]);
  return must(git, ["rev-parse", "--short", "HEAD"]);
}

export const push = (git: Git, branch: string): Promise<string> => must(git, ["push", "-u", "origin", branch]);
