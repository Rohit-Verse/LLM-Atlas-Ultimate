import { lookup } from "node:dns/promises";
import { addressesArePublic, guardWebUrl } from "@/lib/mcp/url-guard";

/**
 * Fetch a public web page from the server without becoming an SSRF primitive.
 *
 * Every hop — the first URL and every redirect — passes `guardWebUrl` and has
 * every DNS answer checked public before it is fetched, so redirects are
 * followed by hand rather than by `fetch`. The remaining hole is DNS rebinding
 * between the check and the connect, recorded in `lib/mcp/url-guard.ts`.
 *
 * Shared by `/api/v1/fetch` (the `web_fetch` tool and the browser's reader
 * view) and `/api/v1/browse` (the browser's embedding check), so the two can
 * never disagree about what the server is willing to reach.
 */

export const MAX_REDIRECTS = 5;

/** A plain browser-like request. Some sites refuse anything that admits to being a bot. */
export const FETCH_USER_AGENT =
  "Mozilla/5.0 (compatible; AtlasFetch/1.0; +https://github.com) AppleWebKit/537.36 (KHTML, like Gecko)";

export type GuardedFetchResult =
  | { ok: true; res: Response; url: string }
  | { ok: false; error: string; status: number };

export async function guardedFetch(
  target: string,
  opts: { signal: AbortSignal; accept?: string },
): Promise<GuardedFetchResult> {
  let current = target.trim();
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const guard = guardWebUrl(current);
      if (!guard.ok || !guard.url) return { ok: false, error: guard.reason ?? "Refused", status: 400 };
      try {
        const records = await lookup(guard.url.hostname, { all: true });
        if (!addressesArePublic(records.map((r) => r.address))) {
          return { ok: false, error: "That host resolves to a private or loopback address.", status: 400 };
        }
      } catch {
        return { ok: false, error: `Could not resolve ${guard.url.hostname}.`, status: 502 };
      }
      const res = await fetch(guard.url, {
        redirect: "manual",
        signal: opts.signal,
        cache: "no-store",
        headers: {
          "user-agent": FETCH_USER_AGENT,
          accept: opts.accept ?? "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        // The body of a redirect is never read; release the connection.
        void res.body?.cancel().catch(() => {});
        current = new URL(location, guard.url).toString();
        continue;
      }
      return { ok: true, res, url: guard.url.toString() };
    }
  } catch (e) {
    const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
    return {
      ok: false,
      error: timedOut ? "The page took too long to answer." : "The page could not be reached.",
      status: 502,
    };
  }
  return { ok: false, error: "Too many redirects.", status: 502 };
}
