/**
 * What the Atlas browser shows, and how an address or a link turns into it.
 *
 * The browser has four kinds of page:
 *
 *  - **project**: a file of the artifact being built, rendered in the sandbox.
 *    A multi-page site is several of these, and a link between them is a
 *    navigation the host performs — the frame is at an opaque origin with its
 *    base URL inherited from Atlas, so left alone `<a href="about.html">`
 *    resolves against Atlas's own route and lands on Atlas's 404 page.
 *  - **web**: an http(s) page on the open web, or on the user's own machine.
 *  - **server**: a page of a server that runs in the project, by its port.
 *  - **search**: a query typed into the address bar. An empty one is a new tab.
 *
 * Pure, so the rules that decide where a click goes are unit tested.
 */

export type BrowserPage =
  | { kind: "project"; path: string; hash: string }
  | { kind: "web"; url: string }
  | { kind: "server"; port: number; path: string }
  | { kind: "search"; query: string };

/** A tab with nothing in it yet. */
export const NEW_TAB: BrowserPage = { kind: "search", query: "" };

/** The scheme the address bar shows for a project page. Display only. */
export const PROJECT_SCHEME = "project:";

/** Collapse `.` and `..` segments, the way a browser resolves a relative URL. */
export function normalizePath(path: string): string {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i + 1);
}

function splitHash(s: string): { path: string; hash: string } {
  const i = s.indexOf("#");
  if (i < 0) return { path: s, hash: "" };
  return { path: s.slice(0, i), hash: s.slice(i) };
}

/** Drop a query string: a static project has nothing to read it with. */
function dropQuery(s: string): string {
  const i = s.indexOf("?");
  return i < 0 ? s : s.slice(0, i);
}

/**
 * Where a link inside a project page goes.
 *
 * `null` means "let the frame handle it": a pure fragment link scrolls or
 * drives a hash router, which the frame already does correctly. `javascript:`,
 * `mailto:`, `tel:` and the like are left to the frame as well.
 */
export function resolveProjectLink(currentPath: string, href: string): BrowserPage | null {
  const raw = href.trim();
  if (!raw || raw.startsWith("#")) return null;
  if (/^https?:\/\//i.test(raw)) return { kind: "web", url: raw };
  if (raw.startsWith("//")) return { kind: "web", url: `https:${raw}` };
  // Any other scheme — mailto:, tel:, javascript:, data:, blob:.
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  const { path, hash } = splitHash(raw);
  const target = dropQuery(path);
  const joined = target.startsWith("/") ? target : dirOf(currentPath) + target;
  let resolved = normalizePath(joined);
  // A directory link means its index page, as on any static host.
  if (!resolved || target.endsWith("/")) resolved = resolved ? `${resolved}/index.html` : "index.html";
  return { kind: "project", path: resolved, hash };
}

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i;

/**
 * What the user meant by what they typed into the address bar.
 *
 * Project files win when the input names one, so `about.html` opens the page
 * rather than searching for the word. Anything that looks like a host becomes
 * a URL — `http` for the user's own machine, where dev servers rarely have
 * TLS, and `https` everywhere else. Everything else is a search.
 */
export function parseAddress(input: string, projectFiles: readonly string[] = []): BrowserPage | null {
  const raw = input.trim();
  if (!raw) return null;

  if (raw.toLowerCase().startsWith(PROJECT_SCHEME)) {
    const rest = raw.slice(PROJECT_SCHEME.length).replace(/^\/+/, "");
    const { path, hash } = splitHash(rest);
    return { kind: "project", path: normalizePath(path) || "index.html", hash };
  }

  if (projectFiles.length) {
    const { path, hash } = splitHash(raw.replace(/^\/+/, ""));
    const p = normalizePath(path);
    if (projectFiles.includes(p)) return { kind: "project", path: p, hash };
  }

  if (/^https?:\/\//i.test(raw)) {
    try {
      return { kind: "web", url: new URL(raw).toString() };
    } catch {
      return { kind: "search", query: raw };
    }
  }

  if (LOCAL_HOST.test(raw)) return { kind: "web", url: new URL(`http://${raw}`).toString() };

  // host.tld, optionally with a port and a path; no spaces.
  if (!/\s/.test(raw) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(raw)) {
    try {
      return { kind: "web", url: new URL(`https://${raw}`).toString() };
    } catch {
      /* fall through to search */
    }
  }

  return { kind: "search", query: raw };
}

/** The text the address bar shows for a page. */
export function displayAddress(page: BrowserPage): string {
  switch (page.kind) {
    case "project":
      return `${page.path}${page.hash}`;
    case "web":
      return page.url;
    case "server":
      return `localhost:${page.port}${page.path === "/" ? "" : page.path}`;
    case "search":
      return page.query;
  }
}

/** An address on this computer that is really a server of the project, which only the project can reach. */
export function atServer(page: BrowserPage, ports: readonly number[]): BrowserPage {
  if (page.kind !== "web" || !ports.length || !isLocalUrl(page.url)) return page;
  const u = new URL(page.url);
  const port = Number(u.port || 80);
  return ports.includes(port) ? { kind: "server", port, path: u.pathname + u.search + u.hash } : page;
}

export function samePage(a: BrowserPage, b: BrowserPage): boolean {
  return displayAddress(a) === displayAddress(b) && a.kind === b.kind;
}

/** Is this URL on the user's own machine or network, which the server cannot check? */
export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "[::1]" ||
      host === "0.0.0.0" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".test")
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export interface BrowserHistory {
  entries: BrowserPage[];
  index: number;
}

export function startHistory(page: BrowserPage): BrowserHistory {
  return { entries: [page], index: 0 };
}

export function currentPage(h: BrowserHistory): BrowserPage {
  return h.entries[h.index];
}

/** Go somewhere new: forward history is discarded, as in every browser. */
export function pushPage(h: BrowserHistory, page: BrowserPage): BrowserHistory {
  if (samePage(currentPage(h), page)) return h;
  const entries = [...h.entries.slice(0, h.index + 1), page];
  // Bounded: a long session of hash-routed clicks should not grow forever.
  const overflow = Math.max(0, entries.length - 100);
  return { entries: entries.slice(overflow), index: entries.length - 1 - overflow };
}

/** Change the current entry in place, e.g. a redirect or an in-page hash change. */
export function replacePage(h: BrowserHistory, page: BrowserPage): BrowserHistory {
  if (samePage(currentPage(h), page)) return h;
  const entries = h.entries.slice();
  entries[h.index] = page;
  return { entries, index: h.index };
}

export function canGoBack(h: BrowserHistory): boolean {
  return h.index > 0;
}

export function canGoForward(h: BrowserHistory): boolean {
  return h.index < h.entries.length - 1;
}

export function goBack(h: BrowserHistory): BrowserHistory {
  return canGoBack(h) ? { ...h, index: h.index - 1 } : h;
}

export function goForward(h: BrowserHistory): BrowserHistory {
  return canGoForward(h) ? { ...h, index: h.index + 1 } : h;
}

// ---------------------------------------------------------------------------
// Embedding policy
// ---------------------------------------------------------------------------

/**
 * Whether a page's response headers allow it to be shown inside another page.
 *
 * Most large sites refuse, with `X-Frame-Options` or CSP `frame-ancestors`, and
 * a refused frame renders as a blank or an error page that script cannot
 * detect. So the server reads the headers first and the browser picks a reader
 * view instead of showing the user an empty box.
 *
 * `frame-ancestors` takes precedence over `X-Frame-Options` when both are set,
 * as the CSP spec requires; a list of specific origins is a refusal here, since
 * Atlas is never on it.
 */
export function frameableFrom(headers: { xFrameOptions?: string | null; csp?: string | null }): boolean {
  const csp = headers.csp ?? "";
  let sawAncestors = false;
  // Several policies are all enforced, so any one refusing is a refusal.
  for (const policy of csp.split(",")) {
    const directive = policy
      .split(";")
      .map((d) => d.trim())
      .find((d) => /^frame-ancestors(\s|$)/i.test(d));
    if (!directive) continue;
    sawAncestors = true;
    const sources = directive.split(/\s+/).slice(1).map((s) => s.toLowerCase());
    // Only a bare wildcard admits an arbitrary embedder.
    if (!sources.includes("*")) return false;
  }
  if (sawAncestors) return true;
  const xfo = (headers.xFrameOptions ?? "").trim().toLowerCase();
  if (xfo === "deny" || xfo === "sameorigin" || xfo.startsWith("allow-from")) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Search fallback
// ---------------------------------------------------------------------------

/** A results page that reads well as text, for when Atlas's own search finds nothing. */
export function fallbackSearchUrl(query: string): string {
  return `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
}

/**
 * The real destination of a search engine's click-tracking link.
 *
 * Bing wraps every result as `bing.com/ck/a?...&u=a1<base64url of the URL>`,
 * and the wrapper redirects with script, which a reader view never runs — so
 * following it as-is lands on an empty page. Anything else is returned as given.
 */
export function unwrapTrackingLink(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  if (/(^|\.)bing\.com$/i.test(url.hostname) && url.pathname === "/ck/a") {
    const u = url.searchParams.get("u");
    if (u && u.startsWith("a1")) {
      try {
        const b64 = u.slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        const decoded = atob(padded);
        if (/^https?:\/\//i.test(decoded)) return decoded;
      } catch {
        /* not base64: keep the wrapper */
      }
    }
  }
  if (/(^|\.)duckduckgo\.com$/i.test(url.hostname) && url.pathname === "/l/") {
    const target = url.searchParams.get("uddg");
    if (target && /^https?:\/\//i.test(target)) return target;
  }
  return href;
}
