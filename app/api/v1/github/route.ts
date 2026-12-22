import { NextRequest } from "next/server";
import {
  ARCHIVE_HOSTS,
  archiveUrl,
  MAX_ARCHIVE_BYTES,
  contentsUrl,
  describeStatus,
  githubHeaders,
  isGithubError,
  normalizeRepoPath,
  parseContents,
  parseRepoRef,
} from "@/lib/github/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Read-only GitHub proxy.
 *
 * Exists for the same reason as the MCP proxy in P6: the browser cannot send a
 * token to api.github.com without exposing it to every script on the page, and
 * §1.3 permits a thin stateless forwarder. The token arrives per-request in
 * `x-github-token`, is used once, and is never stored, logged or echoed.
 *
 * Unlike the MCP proxy this needs no SSRF guard, because the destination is not
 * user-controlled: the host is always api.github.com and the owner, repo, ref
 * and path are each validated against GitHub's own naming rules before they
 * become URL segments. That is the property to preserve — the moment this route
 * accepts a caller-supplied URL it acquires the same SSRF surface, and would need
 * `lib/mcp/url-guard.ts` with it.
 */

const TIMEOUT_MS = 15_000;

interface Body {
  /** "owner/repo", or a github.com URL. */
  repo?: string;
  /** Path inside the repository. Empty lists the root. */
  path?: string;
  /** Branch, tag or SHA. Overrides one parsed from a URL. */
  ref?: string;
  /** Return the whole repository as a zip instead of one path. */
  archive?: boolean;
}

export async function POST(req: NextRequest) {
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const repoRef = parseRepoRef(String(body.repo ?? ""));
  if (isGithubError(repoRef)) return Response.json(repoRef, { status: 400 });
  if (body.ref) {
    const withRef = parseRepoRef(`${repoRef.owner}/${repoRef.repo}`);
    if (isGithubError(withRef)) return Response.json(withRef, { status: 400 });
    if (!/^[A-Za-z0-9._/-]{1,255}$/.test(body.ref)) {
      return Response.json({ error: "That ref contains characters GitHub does not allow." }, { status: 400 });
    }
    repoRef.ref = body.ref;
  }

  if (body.archive === true) {
    return archive(repoRef, req.headers.get("x-github-token")?.trim() || undefined);
  }

  const path = normalizeRepoPath(String(body.path ?? ""));
  if (isGithubError(path)) return Response.json(path, { status: 400 });

  const token = req.headers.get("x-github-token")?.trim() || undefined;

  try {
    const res = await fetch(contentsUrl(repoRef, path), {
      method: "GET",
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // A redirect from api.github.com would be a second URL that never passed
      // the validation above.
      redirect: "manual",
      cache: "no-store",
    });

    if (!res.ok) {
      // GitHub's own status, described — not its error body, which can echo the
      // request and is not something to relay verbatim.
      return Response.json({ error: describeStatus(res.status, repoRef, path) });
    }

    const parsed = parseContents(await res.json(), path);
    if (isGithubError(parsed)) return Response.json(parsed);
    return Response.json(
      Array.isArray(parsed) ? { entries: parsed } : { file: parsed },
    );
  } catch (e) {
    const aborted = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
    return Response.json({
      error: aborted ? "GitHub did not respond in time." : "Could not reach GitHub.",
    });
  }
}

/**
 * The branch and full commit an import was read at, which is what a later
 * publish starts from. Best effort: a rate-limited or refused lookup only means
 * the import has no publish target.
 */
async function commitAt(
  repoRef: Parameters<typeof archiveUrl>[0],
  token?: string,
): Promise<{ ref: string; sha: string } | null> {
  const base = `https://api.github.com/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}`;
  const get = (path: string, accept?: string) =>
    fetch(`${base}${path}`, {
      headers: { ...githubHeaders(token), ...(accept ? { Accept: accept } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
      cache: "no-store",
    });
  try {
    let ref = repoRef.ref;
    if (!ref) {
      const repo = await get("");
      if (!repo.ok) return null;
      ref = String(((await repo.json()) as { default_branch?: unknown }).default_branch ?? "");
      if (!ref) return null;
    }
    const res = await get(`/commits/${ref.split("/").map(encodeURIComponent).join("/")}`, "application/vnd.github.sha");
    if (!res.ok) return null;
    const sha = (await res.text()).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? { ref, sha } : null;
  } catch {
    return null;
  }
}

/**
 * The repository as a zip. GitHub answers the zipball request with a redirect
 * to codeload.github.com; each hop is followed by hand and must stay on
 * GitHub's own hosts, so this route still never fetches a URL the caller chose.
 * The token is sent to api.github.com only, never to the redirect target.
 */
async function archive(repoRef: Parameters<typeof archiveUrl>[0], token?: string): Promise<Response> {
  let url = archiveUrl(repoRef);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const host = new URL(url).hostname;
      const res = await fetch(url, {
        method: "GET",
        headers: host === "api.github.com" ? githubHeaders(token) : { "User-Agent": "atlas" },
        signal: AbortSignal.timeout(60_000),
        redirect: "manual",
        cache: "no-store",
      });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        await res.body?.cancel();
        if (!next) break;
        const target = new URL(next, url);
        if (target.protocol !== "https:" || !ARCHIVE_HOSTS.has(target.hostname)) {
          return Response.json({ error: "GitHub redirected the download somewhere unexpected." }, { status: 502 });
        }
        url = target.toString();
        continue;
      }
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        return Response.json({ error: describeStatus(res.status, repoRef, "") }, { status: res.status === 404 ? 404 : 502 });
      }
      const declared = Number(res.headers.get("content-length") ?? 0);
      if (declared > MAX_ARCHIVE_BYTES) {
        await res.body.cancel();
        return Response.json({ error: "That repository is too large to import (over 60 MB)." }, { status: 413 });
      }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_ARCHIVE_BYTES) {
          await reader.cancel();
          return Response.json({ error: "That repository is too large to import (over 60 MB)." }, { status: 413 });
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.byteLength;
      }
      const read = await commitAt(repoRef, token);
      return new Response(bytes, {
        headers: {
          "Content-Type": "application/zip",
          "Cache-Control": "no-store",
          ...(read ? { "x-atlas-ref": read.ref, "x-atlas-commit": read.sha } : {}),
        },
      });
    }
    return Response.json({ error: "GitHub redirected too many times." }, { status: 502 });
  } catch (e) {
    const aborted = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
    return Response.json({ error: aborted ? "GitHub did not respond in time." : "Could not reach GitHub." }, { status: 504 });
  }
}
