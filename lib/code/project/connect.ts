"use client";

/**
 * Pairing Atlas with a runner: from the link it prints, or a pasted token, to
 * an open project for that folder.
 *
 * A folder is one project however many times it is connected: it is found
 * again by its real path. The token goes to this tab's sessionStorage only,
 * never into the project database or the URL that stays in history.
 */

import { runnerInfo, type RunnerCreds } from "../env/local-runner";
import { createProject, listProjects, updateProject } from "./repo";

export const DEFAULT_RUNNER_URL = "http://127.0.0.1:4377";

/**
 * The runner command for the instructions. `node` directly rather than
 * `npm run runner`, which PowerShell blocks when scripts are disabled.
 */
export const RUNNER_COMMAND = "node runner/atlas-runner.mjs --root <folder>";

/** `#runner=…&token=…` from the link the runner prints. */
export function credsFromHash(hash: string): RunnerCreds | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const url = params.get("runner");
  const token = params.get("token");
  return url && token ? { url, token } : null;
}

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
