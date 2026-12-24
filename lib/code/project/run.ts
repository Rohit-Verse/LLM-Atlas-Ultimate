/**
 * How a project is looked at: as a page, through a server, or not at all.
 * Pure.
 */

export type HowItRuns =
  /** Open this file; nothing has to run. */
  | { kind: "page"; entry: string }
  /** Run this and wait for a port. */
  | { kind: "server"; command: string; /** Where its package.json is, when that is not at the top. */ dir?: string }
  | { kind: "none" };

/** Scripts that start something to look at, most likely first. */
const SERVE = ["dev", "start", "serve", "preview"];

export function howItRuns(files: ReadonlyMap<string, string>): HowItRuns {
  const top = serverIn(files, "");
  if (top) return top;
  const pages = [...files.keys()].filter((p) => /\.html?$/i.test(p));
  // An app in a folder, such as web/. Its index.html is only a part of it, and shows nothing by itself.
  if (!pages.includes("index.html")) {
    for (const p of byDepth([...files.keys()].filter((p) => /^[^.][^\s'"$;&|]*\/package\.json$/.test(p)))) {
      const inside = serverIn(files, p.slice(0, -"/package.json".length));
      if (inside) return inside;
    }
  }
  const entry =
    pages.find((p) => p === "index.html") ??
    // The shallowest index page, then the shallowest page of any name.
    byDepth(pages.filter((p) => /(^|\/)index\.html?$/i.test(p)))[0] ??
    byDepth(pages)[0];
  return entry ? { kind: "page", entry } : { kind: "none" };
}

function serverIn(files: ReadonlyMap<string, string>, dir: string): HowItRuns | null {
  const pkg = files.get(dir ? `${dir}/package.json` : "package.json");
  if (pkg === undefined) return null;
  const parsed = parse(pkg);
  const script = SERVE.find((s) => parsed.scripts[s]);
  if (!script) return null;
  const run = script === "start" ? "npm start" : `npm run ${script}`;
  const command = parsed.installs ? `npm install && ${run}` : run;
  return dir ? { kind: "server", command: `cd ${dir} && ${command}`, dir } : { kind: "server", command };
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
