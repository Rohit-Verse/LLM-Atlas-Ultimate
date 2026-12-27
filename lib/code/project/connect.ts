"use client";

/**
 * From the helper on the person's computer to an open project for its folder.
 *
 * A folder is one project however many times it is connected: it is found
 * again by its real path. The token goes to this tab's sessionStorage only,
 * never into the project database or the URL that stays in history.
 */

import { runnerInfo, type RunnerCreds } from "@/lib/computer/runner";
import { createProject, listProjects, updateProject } from "./repo";

/** Connect to a runner and return the project for its folder, creating it the first time. */
export async function connectFolder(creds: RunnerCreds): Promise<string> {
  const clean = { url: creds.url.trim().replace(/\/+$/, ""), token: creds.token.trim() };
  const info = await runnerInfo(clean);
  // The whole of Code comes with it, and every page that lists projects can connect a folder.
  const { saveRunnerCreds } = await import("@/lib/store/code-store");
  const existing = (await listProjects()).find((p) => p.local?.root === info.root);
  let id: string;
  if (existing) {
    id = existing.id;
    if (existing.local?.runnerUrl !== clean.url) await updateProject(id, { local: { root: info.root, runnerUrl: clean.url } });
  } else {
    id = (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`).slice(0, 12);
    await createProject({ id, name: info.name, origin: "local", files: {}, local: { root: info.root, runnerUrl: clean.url } });
  }
  saveRunnerCreds(id, clean);
  return id;
}
