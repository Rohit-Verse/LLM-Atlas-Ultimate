/**
 * The discovery half of MCP authorization, as pure functions.
 *
 * The MCP authorization spec (2025-06-18) chains three documents:
 *
 *  1. The server answers 401 with `WWW-Authenticate: Bearer resource_metadata="…"`.
 *  2. That URL — or the well-known one beside the server — is its Protected
 *     Resource Metadata (RFC 9728), naming the authorization server(s).
 *  3. The authorization server's metadata (RFC 8414, or OpenID discovery)
 *     names the authorize, token and registration endpoints.
 *
 * Servers written to the earlier spec skip step 2 and serve step 3 from their
 * own origin, so that is the fallback. Everything here is URL arithmetic and
 * validation; the fetching happens in the server route.
 */
import { z } from "zod";

/** `resource_metadata="…"` out of a `WWW-Authenticate` header, if present. */
export function resourceMetadataUrlFrom(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  const m = /resource_metadata\s*=\s*"([^"]+)"/i.exec(header) ?? /resource_metadata\s*=\s*([^\s,]+)/i.exec(header);
  return m?.[1];
}

/** Where a server's Protected Resource Metadata may live, most specific first. */
export function protectedResourceCandidates(mcpUrl: string): string[] {
  const u = new URL(mcpUrl);
  const path = u.pathname.replace(/\/+$/, "");
  const out = [];
  if (path) out.push(`${u.origin}/.well-known/oauth-protected-resource${path}`);
  out.push(`${u.origin}/.well-known/oauth-protected-resource`);
  return out;
}

/**
 * Where an authorization server's metadata may live. RFC 8414 inserts the
 * well-known segment before the issuer's path; OpenID appends it.
 */
export function authServerMetadataCandidates(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/+$/, "");
  if (!path) {
    return [
      `${u.origin}/.well-known/oauth-authorization-server`,
      `${u.origin}/.well-known/openid-configuration`,
    ];
  }
  return [
    `${u.origin}/.well-known/oauth-authorization-server${path}`,
    `${u.origin}/.well-known/openid-configuration${path}`,
    `${u.origin}${path}/.well-known/openid-configuration`,
  ];
}

const resourceMetadataSchema = z.object({
  resource: z.string().optional(),
  authorization_servers: z.array(z.string()).min(1),
  scopes_supported: z.array(z.string()).optional(),
});

export function parseResourceMetadata(json: unknown):
  | { resource?: string; authorizationServer: string; scopes?: string[] }
  | null {
  const r = resourceMetadataSchema.safeParse(json);
  if (!r.success) return null;
  return {
    resource: r.data.resource,
    authorizationServer: r.data.authorization_servers[0],
    scopes: r.data.scopes_supported,
  };
}

const authServerSchema = z.object({
  issuer: z.string().optional(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string().optional(),
  scopes_supported: z.array(z.string()).optional(),
  code_challenge_methods_supported: z.array(z.string()).optional(),
});

export interface AuthServer {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  scopes?: string[];
}

/**
 * The endpoints, or a reason. PKCE with S256 is mandatory under the MCP spec;
 * a server that says it does not support it is refused rather than downgraded.
 */
export function parseAuthServerMetadata(json: unknown): AuthServer | { error: string } {
  const r = authServerSchema.safeParse(json);
  if (!r.success) return { error: "The sign-in server's metadata is missing its endpoints." };
  const methods = r.data.code_challenge_methods_supported;
  if (methods && !methods.includes("S256")) {
    return { error: "The sign-in server does not support PKCE (S256), so Atlas will not use it." };
  }
  return {
    authorizationEndpoint: r.data.authorization_endpoint,
    tokenEndpoint: r.data.token_endpoint,
    registrationEndpoint: r.data.registration_endpoint,
    scopes: r.data.scopes_supported,
  };
}

/**
 * Endpoints for a server written to the 2025-03-26 spec with no metadata at
 * all: the defaults it prescribes, on the MCP server's own origin.
 */
export function defaultAuthServer(mcpUrl: string): AuthServer {
  const { origin } = new URL(mcpUrl);
  return {
    authorizationEndpoint: `${origin}/authorize`,
    tokenEndpoint: `${origin}/token`,
    registrationEndpoint: `${origin}/register`,
  };
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  refresh_token: z.string().optional(),
  expires_in: z.coerce.number().optional(),
  scope: z.string().optional(),
});

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms, when the server said. */
  expiresAt?: number;
}

export function parseTokenResponse(json: unknown, now = Date.now()): Tokens | { error: string } {
  const r = tokenSchema.safeParse(json);
  if (!r.success) {
    const err = (json as { error_description?: string; error?: string } | null) ?? null;
    return { error: err?.error_description || err?.error || "The sign-in server returned no access token." };
  }
  return {
    accessToken: r.data.access_token,
    refreshToken: r.data.refresh_token,
    expiresAt: r.data.expires_in ? now + r.data.expires_in * 1000 : undefined,
  };
}

/** What Atlas registers itself as (RFC 7591): a public client using PKCE. */
export function registrationRequest(redirectUri: string) {
  return {
    client_name: "LLM Atlas",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}
