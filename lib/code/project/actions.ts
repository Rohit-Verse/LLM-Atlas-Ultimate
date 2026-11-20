"use client";

/**
 * Project actions the picker and the workspace share: create, import, export.
 */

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

export async function newProject(name: string, origin: string, files: Record<string, FileContent>): Promise<string> {
  const id = uid().slice(0, 12);
  await createProject({ id, name, origin, files });
  return id;
}

/** A public (or token-readable) GitHub repository, as files. */
export async function fetchGithubRepo(
  repo: string,
  token?: string,
): Promise<ImportResult & { name: string }> {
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
  const slug = repo.replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/, "").split(/[/#?]/).slice(0, 2).join("/");
  return { ...result, name: slug.split("/")[1] || nameFrom(result.stripped ?? "repository") };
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
