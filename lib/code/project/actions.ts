"use client";

/**
 * Project actions the picker and the workspace share: create, import, export.
 */

import { fingerprintAll, type RepoOrigin } from "@/lib/github/push";
import { createProject, readProjectFiles } from "./repo";
import { filesFromZip, nameFrom, projectZip, type ImportResult } from "./transfer";
import type { FileContent } from "./files";

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

export function projectHref(id: string): string {
  return `/code/${encodeURIComponent(id)}`;
}

export async function newProject(
  name: string,
  origin: string,
  files: Record<string, FileContent>,
  github?: RepoOrigin,
): Promise<string> {
  const id = uid().slice(0, 12);
  await createProject({ id, name, origin, files, github });
  return id;
}

/** Text files only: a binary cannot be published as text, so it is never compared. */
export function textFiles(files: Record<string, FileContent>): { path: string; content: string }[] {
  const out: { path: string; content: string }[] = [];
  for (const [path, content] of Object.entries(files)) if (typeof content === "string") out.push({ path, content });
  return out;
}

/** A public (or token-readable) GitHub repository, as files. */
export async function fetchGithubRepo(
  repo: string,
  token?: string,
): Promise<ImportResult & { name: string; github?: RepoOrigin }> {
  const res = await fetch("/api/v1/github", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "x-github-token": token } : {}) },
    body: JSON.stringify({ repo, archive: true }),
  });
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("zip")) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `GitHub import failed (${res.status}).`);
  }
  const result = filesFromZip(new Uint8Array(await res.arrayBuffer()));
  const slug = repo.replace(/^https?:\/\/(?:www\.)?github\.com\//i, "").replace(/\.git$/, "").split(/[/#?]/).slice(0, 2).join("/");
  const [owner, name] = slug.split("/");
  // Without the commit it was read at there is nothing to publish against, so
  // the project still imports, just without a publish target.
  const sha = res.headers.get("x-atlas-commit") ?? "";
  const ref = res.headers.get("x-atlas-ref") ?? "";
  const github: RepoOrigin | undefined =
    owner && name && ref && /^[0-9a-f]{40}$/.test(sha)
      ? { owner, repo: name, ref, sha, fingerprints: fingerprintAll(textFiles(result.files)) }
      : undefined;
  return { ...result, name: name || nameFrom(result.stripped ?? "repository"), github };
}

/** Download a project as a .zip. */
export async function downloadProject(id: string, name: string): Promise<void> {
  const files = await readProjectFiles(id);
  const zip = projectZip(name, files);
  const blob = new Blob([zip as BlobPart], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.trim().replace(/[^\w.-]+/g, "-") || "project"}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
