/**
 * Which pages share one protected document, and when a link must load a new one.
 *
 * Node in the browser needs a page that is cut off from others (cross-origin
 * isolated). Those are headers of a *document*, and going from page to page
 * keeps the document. It used to be `/code` alone that had them, so every way
 * into Code loaded the page anew, and whatever ran before it was gone.
 *
 * Now every page with Atlas's menu has them. Whoever is inside stays in one
 * document: a coding task goes on while its owner reads the news.
 *
 * `artifact` is a page Atlas made in a tab of its own. It has no menu, but only
 * a tab of the same kind can be found again by its name.
 *
 * `next.config.mjs` sends the headers and cannot read this file; the test
 * beside it keeps the two in step.
 */
export const FRAMED = [
  "account", "admin", "artifact", "bench", "chat", "code", "compare", "cost", "datasets", "flow", "learn",
  "models", "news", "notebooks", "playground", "projects", "prompt", "router", 
];

/** Where money or an account is dealt with: other companies' windows must work there. */
const OPEN = ["/pricing", "/login", "/register"];

const pathOf = (href: string) => href.split(/[?#]/)[0];

export const isFramed = (href: string): boolean => FRAMED.includes(pathOf(href).split("/")[1] ?? "");

/** Whether `href` has to be entered by loading a new document. `from` is where the person is now. */
export function needsDocumentNav(href: string, from: string, isolated: boolean): boolean {
  if (!href.startsWith("/")) return false;
  if (OPEN.includes(pathOf(href))) return isolated;
  if (isolated || !isFramed(href)) return false;
  // Code cannot do without. Elsewhere a browser that never isolates (Safari) is
  // not made to load every page anew: only on the way in.
  return pathOf(href).split("/")[1] === "code" || !isFramed(from);
}

const here = (href: string) =>
  typeof window !== "undefined" && needsDocumentNav(href, window.location.pathname, !!window.crossOriginIsolated);

/** Load `href` as a new document when that is needed. False when the router can take it. */
export function enter(href: string): boolean {
  if (!here(href)) return false;
  window.location.assign(href);
  return true;
}

/** For callers without a link: the search, shortcuts, a tool. */
export function navigateTo(href: string, push: (href: string) => void): void {
  if (!enter(href)) push(href);
}

/**
 * Safari does not know the lighter protection (`credentialless`), so there Code
 * alone has the strict one. The same words are in `next.config.mjs`.
 */
export const STRICT_ONLY = /^(?!.*(?:Chrome|Chromium|Android)).*Safari.*$/;
