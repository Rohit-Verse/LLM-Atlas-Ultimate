"use client";

import {
  MCP_PROTOCOL_VERSION,
  flattenContent,
  initializeRequest,
  initializeResult,
  isFailure,
  parseResponse,
  parseTransportBody,
  toolsCallRequest,
  toolsCallResult,
  toolsListRequest,
  toolsListResult,
  type JsonRpcRequest,
  type McpFailure,
  type McpTool,
} from "./protocol";
import { getConnector, updateConnector, type Connector } from "./registry";
import {
  RESOURCE_TOOL,
  flattenPrompt,
  flattenResource,
  promptsGetRequest,
  promptsGetResult,
  promptsListRequest,
  promptsListResult,
  resourcesListRequest,
  resourcesListResult,
  resourcesReadRequest,
  resourcesReadResult,
  withResourceTool,
  type McpPrompt,
  type McpResource,
} from "./resources";
import { freshToken, refreshNow } from "./oauth";

/**
 * Send with the freshest token, and on a 401 refresh once and try again: an
 * access token can expire between the expiry check and the request, and a
 * signed-in connector should not ask to sign in again over that.
 */
async function sendAuthed(
  connector: Connector,
  request: JsonRpcRequest,
  opts: { signal?: AbortSignal } = {},
): Promise<{ raw: unknown; sessionId?: string } | McpFailure> {
  const first = await send(connector, request, { token: await freshToken(connector), signal: opts.signal });
  if (!isFailure(first) || !first.needsSignIn) return first;
  const current = (await getConnector(connector.id)) ?? connector;
  const refreshed = await refreshNow(current);
  if (!refreshed) return first;
  return send(connector, request, { token: refreshed, signal: opts.signal });
}

/**
 * MCP client over the stateless proxy (`/api/v1/mcp`).
 *
 * The browser cannot reach most MCP servers directly — they are third-party
 * origins without CORS — so every request goes through the proxy, which validates
 * the target and forwards the token without storing it. This module is the client
 * half: it decides *what* to send and interprets what comes back, and knows
 * nothing about how the proxy protects itself.
 *
 * Deliberately not a persistent SSE session. The Streamable HTTP transport allows
 * a long-lived stream for server-initiated messages; Atlas uses the
 * request/response half only. A held-open connection per connector would burn a
 * server worker each on the free tier (§1.7) to receive notifications Atlas has
 * nothing to do with — it consumes tools, and tools are request/response.
 */

const PROXY_URL = "/api/v1/mcp";

interface ProxyResponse {
  status: number;
  contentType: string;
  sessionId?: string;
  wwwAuthenticate?: string;
  body: string;
}

/** Send one JSON-RPC request through the proxy and return the parsed envelope. */
async function send(
  connector: Pick<Connector, "id" | "url" | "sessionId" | "protocolVersion">,
  request: JsonRpcRequest,
  opts: { token?: string; signal?: AbortSignal } = {},
): Promise<{ raw: unknown; sessionId?: string } | McpFailure> {
  let res: Response;
  try {
    res = await fetch(PROXY_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        // The token rides in a header, never in the JSON body — a body is the
        // kind of thing that ends up in a log line by accident.
        ...(opts.token ? { "x-connector-token": opts.token } : {}),
      },
      body: JSON.stringify({
        url: connector.url,
        body: request,
        sessionId: connector.sessionId,
        protocolVersion: connector.protocolVersion ?? MCP_PROTOCOL_VERSION,
      }),
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return { error: "Could not reach the Atlas connector proxy." };
  }

  if (!res.ok) {
    // The proxy's refusals (SSRF guard, timeout) are already user-safe strings.
    const detail = await res.json().catch(() => ({ error: `Proxy error ${res.status}` }));
    return { error: String((detail as { error?: string }).error ?? `Proxy error ${res.status}`) };
  }

  const payload = (await res.json()) as ProxyResponse;
  if (payload.status === 401) {
    return {
      error: "This connector needs you to sign in.",
      needsSignIn: true,
      wwwAuthenticate: payload.wwwAuthenticate,
    };
  }
  if (payload.status === 403) {
    return { error: "The connector refused access with these credentials. Sign in again." };
  }
  if (payload.status >= 400) {
    return { error: `Connector returned HTTP ${payload.status}.` };
  }

  const raw = parseTransportBody(payload.contentType, payload.body);
  if (raw === null) {
    return { error: "Connector response was not JSON-RPC. Is that URL an MCP endpoint?" };
  }
  return { raw, sessionId: payload.sessionId };
}

/**
 * Handshake with a connector.
 *
 * Records the negotiated protocol version and any session id, both of which the
 * transport requires on subsequent requests.
 */
export async function initializeConnector(
  connector: Connector,
  opts: { signal?: AbortSignal } = {},
): Promise<
  { serverName: string; protocolVersion: string; capabilities: Record<string, unknown> } | McpFailure
> {
  const sent = await sendAuthed(connector, initializeRequest(), { signal: opts.signal });
  if (isFailure(sent)) return sent;

  const result = parseResponse(sent.raw, initializeResult);
  if (isFailure(result)) return result;

  await updateConnector(connector.id, {
    protocolVersion: result.protocolVersion,
    sessionId: sent.sessionId,
    lastError: undefined,
  });
  return {
    serverName: result.serverInfo.name || connector.name,
    protocolVersion: result.protocolVersion,
    capabilities: result.capabilities,
  };
}

/** Cap on pagination, so a misbehaving server cannot loop forever. */
const MAX_TOOL_PAGES = 10;

/** Discover a connector's tools, following cursors, and cache them. */
export async function discoverTools(
  connector: Connector,
  opts: { signal?: AbortSignal } = {},
): Promise<McpTool[] | McpFailure> {
  const tools: McpTool[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < MAX_TOOL_PAGES; page++) {
    const sent = await sendAuthed(connector, toolsListRequest(cursor), { signal: opts.signal });
    if (isFailure(sent)) return sent;
    const result = parseResponse(sent.raw, toolsListResult);
    if (isFailure(result)) return result;
    tools.push(...result.tools);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }

  await updateConnector(connector.id, { tools, lastError: undefined });
  return tools;
}

/**
 * Call one tool.
 *
 * Two failure modes are kept apart because they mean different things to the
 * model: a protocol/transport failure (the connector is unreachable or refused)
 * and `isError` on an otherwise valid result (the tool ran and reported failure).
 * The second is something the model can reason about and retry differently; the
 * first is not.
 */
export async function callConnectorTool(
  connector: Connector,
  toolName: string,
  args: unknown,
  opts: { signal?: AbortSignal } = {},
): Promise<{ content: string; isError: boolean }> {
  // The read tool Atlas adds for a connector's resources is not a server tool:
  // it is a `resources/read`, behind the same approval as any other call.
  if (toolName === RESOURCE_TOOL && (connector.resources?.length ?? 0) > 0) {
    const uri = (args as { uri?: unknown } | null)?.uri;
    if (typeof uri !== "string" || !uri) return { content: "Give the resource's uri.", isError: true };
    const read = await readResource(connector, uri, opts);
    return isFailure(read) ? { content: read.error, isError: true } : { content: read, isError: false };
  }
  const sent = await sendAuthed(connector, toolsCallRequest(toolName, args), { signal: opts.signal });
  if (isFailure(sent)) {
    void updateConnector(connector.id, { lastError: sent.error });
    return { content: sent.error, isError: true };
  }

  const result = parseResponse(sent.raw, toolsCallResult);
  if (isFailure(result)) {
    void updateConnector(connector.id, { lastError: result.error });
    return { content: result.error, isError: true };
  }

  return { content: flattenContent(result), isError: result.isError };
}

/** Connect and discover in one step, for the "Add connector" flow. */
export async function connectAndDiscover(
  connector: Connector,
  opts: { signal?: AbortSignal } = {},
): Promise<{ serverName: string; tools: McpTool[] } | McpFailure> {
  const init = await initializeConnector(connector, opts);
  if (isFailure(init)) {
    await updateConnector(connector.id, { lastError: init.error });
    return init;
  }
  // Re-read so the session id recorded by `initialize` is on the object used for
  // the tools/list request; servers that issue one reject requests without it.
  const fresh = (await getConnector(connector.id)) ?? connector;
  const tools = await discoverTools(fresh, opts);
  if (isFailure(tools)) {
    await updateConnector(connector.id, { lastError: tools.error });
    return tools;
  }
  // Resources and prompts only when the server says it has them, and never
  // fatal: a connector whose tools work is connected.
  const resources = init.capabilities.resources ? await listResources(fresh, opts) : [];
  const prompts = init.capabilities.prompts ? await listPrompts(fresh, opts) : [];
  const list = isFailure(resources) ? [] : resources;
  await updateConnector(connector.id, {
    tools: withResourceTool(tools, list),
    resources: list,
    prompts: isFailure(prompts) ? [] : prompts,
  });
  return { serverName: init.serverName, tools };
}

const MAX_LIST_PAGES = 10;

/** A connector's resources, following cursors. */
export async function listResources(
  connector: Connector,
  opts: { signal?: AbortSignal } = {},
): Promise<McpResource[] | McpFailure> {
  const out: McpResource[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const sent = await sendAuthed(connector, resourcesListRequest(cursor), opts);
    if (isFailure(sent)) return sent;
    const result = parseResponse(sent.raw, resourcesListResult);
    if (isFailure(result)) return result;
    out.push(...result.resources);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return out;
}

/** One resource, as text. */
export async function readResource(
  connector: Connector,
  uri: string,
  opts: { signal?: AbortSignal } = {},
): Promise<string | McpFailure> {
  const sent = await sendAuthed(connector, resourcesReadRequest(uri), opts);
  if (isFailure(sent)) return sent;
  const result = parseResponse(sent.raw, resourcesReadResult);
  return isFailure(result) ? result : flattenResource(result);
}

/** A connector's prompts, following cursors. */
export async function listPrompts(
  connector: Connector,
  opts: { signal?: AbortSignal } = {},
): Promise<McpPrompt[] | McpFailure> {
  const out: McpPrompt[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const sent = await sendAuthed(connector, promptsListRequest(cursor), opts);
    if (isFailure(sent)) return sent;
    const result = parseResponse(sent.raw, promptsListResult);
    if (isFailure(result)) return result;
    out.push(...result.prompts);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return out;
}

/** A prompt filled in with its arguments, as the text to put in the composer. */
export async function getPrompt(
  connector: Connector,
  name: string,
  args: Record<string, string>,
  opts: { signal?: AbortSignal } = {},
): Promise<string | McpFailure> {
  const sent = await sendAuthed(connector, promptsGetRequest(name, args), opts);
  if (isFailure(sent)) return sent;
  const result = parseResponse(sent.raw, promptsGetResult);
  return isFailure(result) ? result : flattenPrompt(result);
}
