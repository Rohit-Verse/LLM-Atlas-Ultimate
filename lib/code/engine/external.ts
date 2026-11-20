"use client";

/**
 * The tools Code borrows from chat: web search, reading a page, skills and
 * connectors (MCP).
 *
 * Composed, not copied: the calls go to chat's own `executeTool`, so a fix to
 * how search reports a rejected key or how a connector asks for approval
 * reaches both surfaces. Code supplies only what chat's tools read from their
 * context: how to search, how to fetch, which connectors exist, and how to ask.
 */

import type { AgentToolResult } from "@/lib/agent-core/types";
import { executeTool, toolDefsFor, type FetchedPage, type ToolContext } from "@/lib/chat/tools";
import type { WebSource } from "@/lib/chat/types";
import { connectorsIndexBlock, connectorToolDefs, runMcpTool } from "@/lib/mcp/bridge";
import { callConnectorTool } from "@/lib/mcp/client";
import type { PendingApproval } from "@/lib/mcp/approval";
import { listEnabledConnectors, type Connector } from "@/lib/mcp/registry";
import { skillsIndexBlock } from "@/lib/skills/disclosure";
import { getSkill, listEnabledSkills } from "@/lib/skills/registry";
import type { ToolDef } from "@/lib/router";

export interface ExternalTools {
  defs: ToolDef[];
  run: (name: string, args: string) => Promise<AgentToolResult>;
  /** Index blocks for the system prompt. */
  promptBlocks: string[];
}

const WANTED = new Set(["web_search", "web_fetch", "skill"]);

async function search(
  query: string,
  count: number,
  opts: { searchKey: string; provider: string },
): Promise<{ sources: WebSource[]; error?: string }> {
  try {
    const res = await fetch("/api/v1/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(opts.searchKey ? { "x-search-key": opts.searchKey } : {}) },
      body: JSON.stringify({ query, count, provider: opts.provider }),
    });
    const j = await res.json();
    return {
      sources: Array.isArray(j.sources) ? (j.sources as WebSource[]) : [],
      error: typeof j.error === "string" ? j.error : undefined,
    };
  } catch {
    return { sources: [], error: "The search request did not complete." };
  }
}

async function fetchPage(url: string): Promise<FetchedPage | { error: string }> {
  try {
    const res = await fetch("/api/v1/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const j = (await res.json()) as Partial<FetchedPage> & { error?: string };
    if (!res.ok || j.error) return { error: j.error ?? `The fetch failed (${res.status}).` };
    return { url: j.url ?? url, title: j.title ?? "", content: j.content ?? "", contentType: j.contentType, truncated: j.truncated };
  } catch {
    return { error: "The fetch request did not complete." };
  }
}

export async function loadExternalTools(opts: {
  web: boolean;
  searchKey: string;
  searchProvider: string;
  signal: AbortSignal;
  requestApproval: (pending: PendingApproval) => Promise<boolean>;
}): Promise<ExternalTools> {
  const [skills, connectors] = await Promise.all([
    listEnabledSkills().catch(() => []),
    listEnabledConnectors().catch(() => [] as Connector[]),
  ]);
  const usable = connectors.filter((c) => c.enabled && c.tools.length > 0);

  const defs = [
    ...toolDefsFor({
      webSearch: opts.web,
      hasProject: false,
      memory: false,
      hasSkills: skills.length > 0,
      github: false,
      hasArtifact: false,
      buildMode: false,
      codeExecution: false,
      hasFoldedContext: false,
      subagents: false,
    }).filter((d) => WANTED.has(d.function.name)),
    ...connectorToolDefs(usable),
  ];

  const ctx: ToolContext = {
    signal: opts.signal,
    search: (q, count) => search(q, count, { searchKey: opts.searchKey, provider: opts.searchProvider }),
    fetchPage,
    skills: { list: listEnabledSkills, get: getSkill },
    runMcpTool: (name, args) =>
      runMcpTool(name, args, {
        connectors: usable,
        requestApproval: opts.requestApproval,
        invoke: async (c, tool, a) => {
          const full = usable.find((x) => x.id === c.id);
          if (!full) return { content: "Connector is no longer available.", isError: true };
          return callConnectorTool(full, tool, a, { signal: opts.signal });
        },
      }),
  };

  return {
    defs,
    async run(name, args) {
      const r = await executeTool(name, args, ctx);
      const display =
        name === "web_search" && r.sources ? `${r.sources.length} results` : name.startsWith("mcp__") ? name.split("__").pop() : undefined;
      return { content: r.content, isError: r.isError, sources: r.sources, display };
    },
    promptBlocks: [skills.length ? skillsIndexBlock(skills) : "", usable.length ? connectorsIndexBlock(usable) : ""],
  };
}
