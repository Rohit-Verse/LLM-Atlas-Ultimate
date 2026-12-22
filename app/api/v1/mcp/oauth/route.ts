import { lookup } from "node:dns/promises";
import { NextRequest } from "next/server";
import { addressesArePublic, guardConnectorUrl } from "@/lib/mcp/url-guard";
import {
  authServerMetadataCandidates,
  defaultAuthServer,
  parseAuthServerMetadata,
  parseResourceMetadata,
  protectedResourceCandidates,
  registrationRequest,
  resourceMetadataUrlFrom,
  type AuthServer,
} from "@/lib/mcp/oauth-meta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The server half of connector sign-in: discovery, client registration and the
 * token exchange.
 *
 * Server-side because sign-in servers rarely allow cross-origin calls to their
 * metadata and token endpoints. That makes this an outbound-request primitive,
 * so every URL — including ones named inside fetched documents — passes the same
 * guard as the connector proxy: https only, no private or local hosts, every
 * DNS answer public, no redirects followed, a short timeout and a size cap.
 *
 * Nothing is stored. The authorization code arrives from the browser, the
 * tokens go straight back to it, and the browser seals them.
 */

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 256 * 1024;

function bad(error: string, status = 400) {
  return Response.json({ error }, { status });
}

async function guardedFetch(raw: string, init: RequestInit = {}): Promise<Response | { error: string }> {
  const guard = guardConnectorUrl(raw);
  if (!guard.ok || !guard.url) return { error: guard.reason ?? "Refused." };
  try {
    const records = await lookup(guard.url.hostname, { all: true });
    if (!addressesArePublic(records.map((r) => r.address))) {
      return { error: `${guard.url.hostname} resolves to a private address.` };
    }
  } catch {
    return { error: `Could not resolve ${guard.url.hostname}.` };
  }
  try {
    const res = await fetch(guard.url, {
      ...init,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) return { error: "The sign-in server redirected; not followed." };
    return res;
  } catch {
    return { error: `Could not reach ${guard.url.hostname}.` };
  }
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (text.length > MAX_BYTES) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The first candidate URL that answers 200 with JSON. */
async function firstJson(urls: string[]): Promise<{ url: string; json: unknown } | null> {
  for (const url of urls) {
    const res = await guardedFetch(url, { headers: { accept: "application/json" } });
    if ("error" in res || !res.ok) continue;
    const json = await readJson(res);
    if (json) return { url, json };
  }
  return null;
}

async function discover(mcpUrl: string, wwwAuthenticate?: string) {
  const advertised = resourceMetadataUrlFrom(wwwAuthenticate);
  const prm = await firstJson([...(advertised ? [advertised] : []), ...protectedResourceCandidates(mcpUrl)]);
  const resourceMeta = prm ? parseResourceMetadata(prm.json) : null;

  let server: AuthServer | { error: string };
  if (resourceMeta) {
    const meta = await firstJson(authServerMetadataCandidates(resourceMeta.authorizationServer));
    server = meta
      ? parseAuthServerMetadata(meta.json)
      : { error: "The connector named a sign-in server whose metadata could not be read." };
  } else {
    // A server written to the earlier spec: metadata on its own origin, or
    // the default endpoints.
    const meta = await firstJson(authServerMetadataCandidates(new URL(mcpUrl).origin));
    server = meta ? parseAuthServerMetadata(meta.json) : defaultAuthServer(mcpUrl);
  }
  if ("error" in server) return bad(server.error, 502);

  // Every endpoint the documents named must pass the same guard before the
  // browser is sent to it or this route calls it.
  for (const u of [server.authorizationEndpoint, server.tokenEndpoint, server.registrationEndpoint]) {
    if (u && !guardConnectorUrl(u).ok) return bad("The sign-in server named an endpoint Atlas will not use.", 502);
  }
  return Response.json({
    ...server,
    resource: resourceMeta?.resource ?? mcpUrl,
    scopes: resourceMeta?.scopes ?? server.scopes,
  });
}

async function register(registrationEndpoint: string, redirectUri: string) {
  const res = await guardedFetch(registrationEndpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(registrationRequest(redirectUri)),
  });
  if ("error" in res) return bad(res.error, 502);
  const json = (await readJson(res)) as { client_id?: string; error_description?: string; error?: string } | null;
  if (!res.ok || !json?.client_id) {
    return bad(
      json?.error_description || json?.error ||
        "The sign-in server would not register Atlas automatically. Paste an access token instead.",
      502,
    );
  }
  return Response.json({ clientId: json.client_id });
}

async function token(tokenEndpoint: string, form: string) {
  const res = await guardedFetch(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: form,
  });
  if ("error" in res) return bad(res.error, 502);
  const json = await readJson(res);
  // Relayed as-is: the browser parses it, and an OAuth error object carries the
  // sentence the user needs ("code expired").
  return Response.json({ status: res.status, body: json });
}

export async function POST(req: NextRequest) {
  let p: Record<string, unknown>;
  try {
    p = (await req.json()) as Record<string, unknown>;
  } catch {
    return bad("Body must be JSON.");
  }
  const str = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : "");
  switch (p.op) {
    case "discover":
      if (!str("url")) return bad("url is required");
      return discover(str("url"), str("wwwAuthenticate") || undefined);
    case "register":
      if (!str("registrationEndpoint") || !str("redirectUri")) return bad("registrationEndpoint and redirectUri are required");
      return register(str("registrationEndpoint"), str("redirectUri"));
    case "token":
      if (!str("tokenEndpoint") || !str("form")) return bad("tokenEndpoint and form are required");
      return token(str("tokenEndpoint"), str("form"));
    default:
      return bad("Unknown op.");
  }
}
