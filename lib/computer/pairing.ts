/**
 * How this tab and the helper on the person's computer find each other: the
 * line that starts it, and the link it prints.
 *
 * The link opens a tab of its own. Whoever is waiting in another tab is told,
 * so what was begun there goes on by itself. Pure, apart from that.
 */
import type { RunnerCreds } from "./runner";

export const DEFAULT_RUNNER_URL = "http://127.0.0.1:4377";

export type HelperMay = "all" | "files" | "look";

const DEFAULT_ATLAS = /^http:\/\/localhost:300[01]$/;

/**
 * The line that starts the helper. `node` directly and not `npm run runner`,
 * which PowerShell blocks when scripts are disabled.
 */
export function helperCommand(o: { folder?: string; may?: HelperMay; atlas?: string }): string {
  const folder = o.folder?.trim().replace(/["\r\n]/g, "").replace(/\\+$/, "");
  return [
    "node runner/atlas-runner.mjs",
    `--root "${folder || "."}"`,
    o.atlas && !DEFAULT_ATLAS.test(o.atlas) ? `--atlas ${o.atlas}` : "",
    o.may === "look" ? "--read-only" : o.may === "files" ? "--no-exec" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** `#runner=…&token=…` from the link the helper prints. */
export function credsFromHash(hash: string): RunnerCreds | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const url = params.get("runner");
  const token = params.get("token");
  return url && token ? { url, token } : null;
}

/** The whole link, or only the code at its end. */
export function credsFromPaste(text: string): RunnerCreds | null {
  const said = text.trim();
  if (!said) return null;
  return said.includes("#") ? credsFromHash(said.slice(said.indexOf("#"))) : /^[\w-]{16,}$/.test(said) ? { url: DEFAULT_RUNNER_URL, token: said } : null;
}

const CHANNEL = "atlas-computer";
const open = () => (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL));

/** The link was opened here: tell the tab that is waiting for it. */
export function tellOtherTabs(creds: RunnerCreds): void {
  const c = open();
  c?.postMessage(creds);
  c?.close();
}

/** Be told when the link is opened in another tab. Returns what ends that. */
export function whenPaired(fn: (creds: RunnerCreds) => void): () => void {
  const c = open();
  if (c) c.onmessage = (e: MessageEvent<Partial<RunnerCreds> | null>) => typeof e.data?.url === "string" && typeof e.data.token === "string" && fn({ url: e.data.url, token: e.data.token });
  return () => c?.close();
}
