import { inlineRuntimeScripts, needsInlineRuntime, runtimeFilesIn, runtimeUrl } from "./artifact-runtime-inline";

/**
 * Kept for the session, so the libraries of a page are read once and not once
 * per page. By full address, so two origins never share one. Promises are kept,
 * not only results: two pages that start together ask once between them.
 *
 * A failure is NOT kept, so the next page asks again. Keeping it left every
 * page of a session without its libraries after one bad moment: a server still
 * copying them, a connection that dropped.
 */
const cache = new Map<string, Promise<string | null>>();

export function loadRuntimeFile(url: string): Promise<string | null> {
  let hit = cache.get(url);
  if (!hit) {
    hit = fetch(url)
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null)
      .then((code) => {
        if (code == null) cache.delete(url);
        return code;
      });
    cache.set(url, hit);
  }
  return hit;
}

/** What each of these files holds. One that cannot be read is left out. */
export async function loadRuntimeFiles(origin: string, files: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const loaded = await Promise.all(files.map((f) => loadRuntimeFile(runtimeUrl(origin, f))));
  return new Map(files.flatMap((f, i) => (loaded[i] == null ? [] : [[f, loaded[i]!] as const])));
}

/** A page with its libraries written into it, where its frame cannot fetch them; see `artifact-runtime-inline.ts`. */
export async function withRuntime(doc: string, origin: string): Promise<string> {
  const files = needsInlineRuntime(origin) ? runtimeFilesIn(doc) : [];
  return files.length ? inlineRuntimeScripts(doc, await loadRuntimeFiles(origin, files)) : doc;
}
