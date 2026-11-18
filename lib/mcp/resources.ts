/**
 * MCP resources and prompts: requests, result shapes, and how each becomes text.
 *
 * Tools are what the model calls; resources are things a server can show
 * (files, records, pages) and prompts are templates the *user* picks. Atlas
 * lists both when a connector says it has them, offers resources to the model
 * through one read tool, and offers prompts to the user in the Connectors
 * dialog — which is who the MCP spec says should choose them.
 */
import { z } from "zod";
import { JSONRPC_VERSION, MAX_RESULT_CHARS, newRequestId, type JsonRpcRequest, type McpTool } from "./protocol";

const req = (method: string, params?: Record<string, unknown>): JsonRpcRequest => ({
  jsonrpc: JSONRPC_VERSION,
  id: newRequestId(),
  method,
  ...(params ? { params } : {}),
});

export const resourcesListRequest = (cursor?: string) => req("resources/list", cursor ? { cursor } : undefined);
export const resourcesReadRequest = (uri: string) => req("resources/read", { uri });
export const promptsListRequest = (cursor?: string) => req("prompts/list", cursor ? { cursor } : undefined);
export const promptsGetRequest = (name: string, args: Record<string, string>) =>
  req("prompts/get", { name, arguments: args });

export const mcpResource = z.object({
  uri: z.string().min(1),
  name: z.string().default(""),
  title: z.string().optional(),
  description: z.string().optional(),
  mimeType: z.string().optional(),
});
export type McpResource = z.infer<typeof mcpResource>;

export const resourcesListResult = z.object({
  resources: z.array(mcpResource),
  nextCursor: z.string().optional(),
});

export const resourcesReadResult = z.object({
  contents: z.array(
    z.looseObject({
      uri: z.string().optional(),
      mimeType: z.string().optional(),
      text: z.string().optional(),
      blob: z.string().optional(),
    }),
  ),
});
export type ResourcesReadResult = z.infer<typeof resourcesReadResult>;

export const mcpPrompt = z.object({
  name: z.string().min(1),
  title: z.string().optional(),
  description: z.string().optional(),
  arguments: z
    .array(z.object({ name: z.string(), description: z.string().optional(), required: z.boolean().optional() }))
    .optional(),
});
export type McpPrompt = z.infer<typeof mcpPrompt>;

export const promptsListResult = z.object({
  prompts: z.array(mcpPrompt),
  nextCursor: z.string().optional(),
});

export const promptsGetResult = z.object({
  description: z.string().optional(),
  messages: z.array(
    z.object({
      role: z.string(),
      content: z.looseObject({ type: z.string(), text: z.string().optional() }),
    }),
  ),
});
export type PromptsGetResult = z.infer<typeof promptsGetResult>;

const clip = (text: string) =>
  text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n…truncated (${text.length} chars)` : text;

/** A read resource as text. Binary parts are named, not inlined. */
export function flattenResource(result: ResourcesReadResult): string {
  const parts = result.contents.map((c) => {
    if (typeof c.text === "string") return c.text;
    if (typeof c.blob === "string") {
      const bytes = Math.floor((c.blob.length * 3) / 4);
      return `[binary ${c.mimeType ?? "data"} omitted: ${bytes} bytes]`;
    }
    return "";
  });
  const text = parts.filter(Boolean).join("\n\n").trim();
  return text ? clip(text) : "The resource was empty.";
}

/** A filled-in prompt as the text to put in the composer. */
export function flattenPrompt(result: PromptsGetResult): string {
  return result.messages
    .map((m) => (m.content.type === "text" && m.content.text ? m.content.text : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

/**
 * The name of the read tool added to a connector that has resources. Not
 * offered when the server already has a tool by that name.
 */
export const RESOURCE_TOOL = "read_resource";
const MAX_LISTED = 25;

/** The synthetic tool through which the model reads a connector's resources. */
export function resourceTool(resources: McpResource[]): McpTool {
  const listed = resources
    .slice(0, MAX_LISTED)
    .map((r) => `- ${r.title || r.name || r.uri}: ${r.uri}`)
    .join("\n");
  const more = resources.length > MAX_LISTED ? `\n…and ${resources.length - MAX_LISTED} more` : "";
  return {
    name: RESOURCE_TOOL,
    description: `Read one of this connector's resources by URI. Available:\n${listed}${more}`,
    inputSchema: {
      type: "object",
      properties: { uri: { type: "string", description: "The resource URI, exactly as listed." } },
      required: ["uri"],
    },
    annotations: { readOnlyHint: true },
  };
}

/** The tools to cache for a connector: the server's own, plus the read tool. */
export function withResourceTool(tools: McpTool[], resources: McpResource[]): McpTool[] {
  if (!resources.length || tools.some((t) => t.name === RESOURCE_TOOL)) return tools;
  return [...tools, resourceTool(resources)];
}
