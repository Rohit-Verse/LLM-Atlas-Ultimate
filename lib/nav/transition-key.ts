/**
 * The key the route fade remounts on.
 *
 * The fade works by remounting the page subtree whenever its key changes. Keyed
 * on the full pathname, moving between two conversations — `/chat/a` to
 * `/chat/b`, or the first send's `/chat` to `/chat/<id>` — remounted the whole
 * chat, discarding everything it held in React state: the side panel a build
 * had just opened, a drafted plan, research progress. Sections listed here keep
 * one key for every address inside them; their own layout decides what an
 * address change means.
 */
const PERSISTENT_SECTIONS = ["/chat"];

export function transitionKey(pathname: string | null): string {
  const path = pathname ?? "";
  for (const section of PERSISTENT_SECTIONS) {
    if (path === section || path.startsWith(`${section}/`)) return section;
  }
  return path;
}
