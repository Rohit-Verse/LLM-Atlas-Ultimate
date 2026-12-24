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
import { executeTool, toolDefsFor, type ToolContext } from "@/lib/chat/tools";
import type { WebSource } from "@/lib/chat/types";
import { readPage } from "@/lib/research/client";
import type { WebAnswer } from "@/lib/research/search";
import { connectorsIndexBlock, connectorToolDefs, runMcpTool } from "@/lib/mcp/bridge";
import { callConnectorTool } from "@/lib/mcp/client";
import type { PendingApproval } from "@/lib/mcp/approval";
import { listEnabledConnectors, type Connector } from "@/lib/mcp/registry";
import { skillsFor, skillsIndexBlock } from "@/lib/skills/disclosure";
import { getSkill, listEnabledSkills } from "@/lib/skills/registry";
import type { ToolDef } from "@/lib/router";

export interface ExternalTools {
  defs: ToolDef[];
  run: (name: string, args: string) => Promise<AgentToolResult>;
  /** Index blocks for the system prompt. */
  promptBlocks: string[];
}

const WANTED = new Set(["web_search", "web_fetch", "skill"]);

export async function loadExternalTools(opts: {
  /** What was asked for. Decides which of the built-in skills are worth naming. */
  about: string;
  web: boolean;
  search: (query: string, count: number) => Promise<WebAnswer>;
  signal: AbortSignal;
  requestApproval: (pending: PendingApproval) => Promise<boolean>;
}): Promise<ExternalTools> {
  const [skills, connectors] = await Promise.all([
    listEnabledSkills().then((all) => skillsFor(all, opts.about)).catch(() => []),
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
      hasFiles: false,
      buildMode: false,
      codeExecution: false,
      hasFoldedContext: false,
      subagents: false,
    }).filter((d) => WANTED.has(d.function.name)),
    ...connectorToolDefs(usable),
  ];

  const ctx: ToolContext = {
    signal: opts.signal,
    search: opts.search,
    fetchPage: readPage,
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
    promptBlocks: [skillsIndexBlock(skills), usable.length ? connectorsIndexBlock(usable) : ""],
  };
}
