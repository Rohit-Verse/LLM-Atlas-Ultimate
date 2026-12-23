/**
 * How a project is looked at: as a page, through a server, or not at all.
 * Pure.
 */

export type HowItRuns =
  /** Open this file; nothing has to run. */
  | { kind: "page"; entry: string }
  /** Run this and wait for a port. */
  | { kind: "server"; command: string }
  | { kind: "none" };

/** Scripts that start something to look at, most likely first. */
const SERVE = ["dev", "start", "serve", "preview"];

export function howItRuns(files: ReadonlyMap<string, string>): HowItRuns {
  const pkg = files.get("package.json");
  if (pkg !== undefined) {
    const parsed = parse(pkg);
    const script = SERVE.find((s) => parsed.scripts[s]);
    if (script) {
      const run = script === "start" ? "npm start" : `npm run ${script}`;
      return { kind: "server", command: parsed.installs ? `npm install && ${run}` : run };
    }
  }
  const pages = [...files.keys()].filter((p) => /\.html?$/i.test(p));
  const entry =
    pages.find((p) => p === "index.html") ??
    // The shallowest index page, then the shallowest page of any name.
    byDepth(pages.filter((p) => /(^|\/)index\.html?$/i.test(p)))[0] ??
    byDepth(pages)[0];
  return entry ? { kind: "page", entry } : { kind: "none" };
}

const depth = (p: string) => p.split("/").length;
const byDepth = (paths: string[]) => [...paths].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));

function parse(text: string): { scripts: Record<string, string>; installs: boolean } {
  try {
    const v = JSON.parse(text) as { scripts?: Record<string, string>; dependencies?: object; devDependencies?: object };
    return {
      scripts: v.scripts ?? {},
      installs: Object.keys(v.dependencies ?? {}).length + Object.keys(v.devDependencies ?? {}).length > 0,
    };
  } catch {
    // Half written, or not JSON: treated as if it said nothing.
    return { scripts: {}, installs: false };
  }
}
