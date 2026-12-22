"use client";

/**
 * Signing in to a connector, in the browser.
 *
 * The flow is OAuth 2.1 authorization code with PKCE, as the MCP spec
 * requires:
 *
 *   start   — discover the sign-in server, register Atlas with it if it allows
 *             that, make a PKCE pair, and open its sign-in page.
 *   finish  — on the callback page, check the state, exchange the code (with
 *             the verifier) for tokens, and seal them on the connector record.
 *   refresh — before a call, swap an expired access token using the refresh
 *             token, so a connector stays signed in.
 *
 * The person signs in on the provider's own page; Atlas never sees a password.
 * The PKCE verifier waits in localStorage between the two halves — it has to,
 * because the callback opens in a different window — and is deleted the moment
 * it is used, or after ten minutes.
 */
import { authorizeUrl, createPkce, parseCallback, refreshRequestBody, tokenRequestBody } from "./pkce";
import { parseTokenResponse, type Tokens } from "./oauth-meta";
import {
  connectorRefreshToken,
  connectorToken,
  getConnector,
  isTokenExpired,
  saveConnector,
  updateConnector,
  type Connector,
} from "./registry";

const ROUTE = "/api/v1/mcp/oauth";
const PENDING_PREFIX = "atlas-mcp-oauth:";
const PENDING_TTL_MS = 10 * 60_000;
/** Windows that finished a sign-in say so here, so the dialog can refresh. */
export const OAUTH_CHANNEL = "atlas-mcp-oauth";

export function redirectUri(): string {
  return `${window.location.origin}/oauth/callback`;
}

interface Pending {
  connectorId: string;
  verifier: string;
  clientId: string;
  tokenEndpoint: string;
  resource?: string;
  redirectUri: string;
  createdAt: number;
}

async function call<T>(body: Record<string, unknown>): Promise<T | { error: string }> {
  try {
    const res = await fetch(ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as T & { error?: string };
    if (!res.ok || json.error) return { error: json.error ?? `Sign-in request failed (${res.status}).` };
    return json;
  } catch {
    return { error: "Could not reach Atlas's sign-in helper." };
  }
}

function sweepPending(now = Date.now()) {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (!k?.startsWith(PENDING_PREFIX)) continue;
    try {
      const p = JSON.parse(localStorage.getItem(k) ?? "{}") as Pending;
      if (!p.createdAt || now - p.createdAt > PENDING_TTL_MS) localStorage.removeItem(k);
    } catch {
      localStorage.removeItem(k);
    }
  }
}

/**
 * Everything up to the sign-in page. Returns the URL to open, or why not.
 *
 * `wwwAuthenticate` is the header the connector sent with its 401, which may
 * name where its metadata lives.
 */
export async function startSignIn(
  connector: Connector,
  wwwAuthenticate?: string,
): Promise<{ url: string } | { error: string }> {
  const meta = await call<{
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    resource: string;
    scopes?: string[];
  }>({ op: "discover", url: connector.url, wwwAuthenticate });
  if ("error" in meta) return meta;

  const redirect = redirectUri();
  // A client id registered for this redirect is reused; a new origin (a
  // deploy, a port change) registers again.
  let clientId = connector.oauth?.redirectUri === redirect ? connector.clientId : undefined;
  if (!clientId) {
    if (!meta.registrationEndpoint) {
      return {
        error:
          "This connector's sign-in server does not let apps register themselves. Paste an access token instead.",
      };
    }
    const reg = await call<{ clientId: string }>({
      op: "register",
      registrationEndpoint: meta.registrationEndpoint,
      redirectUri: redirect,
    });
    if ("error" in reg) return reg;
    clientId = reg.clientId;
  }

  await updateConnector(connector.id, {
    clientId,
    oauth: { tokenEndpoint: meta.tokenEndpoint, resource: meta.resource, redirectUri: redirect },
  });

  const pkce = await createPkce();
  sweepPending();
  const pending: Pending = {
    connectorId: connector.id,
    verifier: pkce.verifier,
    clientId,
    tokenEndpoint: meta.tokenEndpoint,
    resource: meta.resource,
    redirectUri: redirect,
    createdAt: Date.now(),
  };
  localStorage.setItem(PENDING_PREFIX + pkce.state, JSON.stringify(pending));

  return {
    url: authorizeUrl({
      authorizationEndpoint: meta.authorizationEndpoint,
      clientId,
      redirectUri: redirect,
      scope: meta.scopes?.join(" "),
      resource: meta.resource,
      challenge: pkce.challenge,
      state: pkce.state,
    }),
  };
}

async function exchange(tokenEndpoint: string, form: string): Promise<Tokens | { error: string }> {
  const res = await call<{ status: number; body: unknown }>({ op: "token", tokenEndpoint, form });
  if ("error" in res) return res;
  return parseTokenResponse(res.body);
}

/** The callback page's half. Returns the connector that is now signed in. */
export async function finishSignIn(callbackUrl: string): Promise<{ connectorId: string } | { error: string }> {
  const state = new URL(callbackUrl).searchParams.get("state") ?? "";
  const key = PENDING_PREFIX + state;
  const raw = state ? localStorage.getItem(key) : null;
  // Single use, whatever happens next.
  localStorage.removeItem(key);
  if (!raw) return { error: "This sign-in was not started here, or it expired. Start it again from Connectors." };
  const pending = JSON.parse(raw) as Pending;
  if (Date.now() - pending.createdAt > PENDING_TTL_MS) {
    return { error: "This sign-in took too long and expired. Start it again from Connectors." };
  }

  const cb = parseCallback(callbackUrl, state);
  if (cb.error || !cb.code) return { error: cb.error ?? "No authorization code came back." };

  const tokens = await exchange(
    pending.tokenEndpoint,
    tokenRequestBody({
      code: cb.code,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      verifier: pending.verifier,
      resource: pending.resource,
    }),
  );
  if ("error" in tokens) return tokens;

  const connector = await getConnector(pending.connectorId);
  if (!connector) return { error: "The connector was removed while signing in." };
  const saved = await saveConnector({
    id: connector.id,
    name: connector.name,
    url: connector.url,
    token: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
    clientId: pending.clientId,
  });
  if ("error" in saved) return saved;
  await updateConnector(connector.id, { lastError: undefined });
  return { connectorId: connector.id };
}

/**
 * The token to send, refreshed first if it has expired. Falls back to the
 * stored token when there is nothing to refresh with: the server's 401 then
 * tells the user to sign in again, which is the truth.
 */
export async function freshToken(connector: Connector): Promise<string | undefined> {
  const current = await getConnector(connector.id);
  if (!current) return connectorToken(connector.id);
  if (!isTokenExpired(current) || !current.oauth?.tokenEndpoint || !current.clientId) {
    return connectorToken(connector.id);
  }
  return (await refreshNow(current)) ?? connectorToken(connector.id);
}

/** Swap the refresh token for a new access token now. Undefined when it cannot. */
export async function refreshNow(connector: Connector): Promise<string | undefined> {
  const refreshToken = await connectorRefreshToken(connector.id);
  if (!refreshToken || !connector.oauth?.tokenEndpoint || !connector.clientId) return undefined;
  const tokens = await exchange(
    connector.oauth.tokenEndpoint,
    refreshRequestBody({ refreshToken, clientId: connector.clientId, resource: connector.oauth.resource }),
  );
  if ("error" in tokens) return undefined;
  const saved = await saveConnector({
    id: connector.id,
    name: connector.name,
    url: connector.url,
    token: tokens.accessToken,
    // Rotation: a server that issues a new refresh token expects the old one gone.
    ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
    expiresAt: tokens.expiresAt,
  });
  return "error" in saved ? undefined : tokens.accessToken;
}

/** Forget a connector's tokens. The record and its tools stay. */
export async function signOut(connector: Connector): Promise<void> {
  const { clearConnectorTokens } = await import("./registry");
  await clearConnectorTokens(connector.id);
}

/**
 * Open the sign-in page. The window is opened synchronously by the caller's
 * click (so it is not blocked) and pointed at the URL once it is known; with no
 * window, the page itself goes, and the callback brings the person back.
 */
export function openSignIn(win: Window | null, url: string): void {
  if (win && !win.closed) win.location.href = url;
  else window.location.assign(url);
}
