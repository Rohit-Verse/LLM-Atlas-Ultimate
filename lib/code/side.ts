import { executeTool, toolDefsFor } from "@/lib/chat/tools";
import { CODE_READ_TOOLS, CODE_TOOL_DEFS, SeenFiles, runCodeTool } from "@/lib/code/tools";
import { ShellManager } from "@/lib/code/tools/shells";
import { netChanges } from "@/lib/code/engine/review";
import { taskAsText } from "@/lib/handoff/to-chat";
import { readPage, searchFromHere } from "@/lib/research/client";
import type { SideTools, SideWork } from "@/lib/side/side-chat";
import { useCodeStore } from "@/lib/store/code-store";

const MOST = 60_000;
const WEB = new Set(["web_search", "web_fetch"]);
/** It has no commands of its own to read from. */
const READS = new Set([...CODE_READ_TOOLS].filter((n) => n !== "bash_output"));

/** The wish at the start and the last word on it are what must not be missing. */
const middleOut = (text: string) => (text.length <= MOST ? text : `${text.slice(0, MOST / 4)}\n\n(… a part is left out here)\n\n${text.slice(-(MOST * 3) / 4)}`);

/** What a side chat of a task knows, and what it may look into: the project, and the web. */
export function sideOfTask(modelId: string, headers: Record<string, string>): SideWork {
  return {
    modelId,
    headers,
    about: () => {
      const s = useCodeStore.getState();
      return middleOut(taskAsText(s.project?.name ?? "project", s.trace, netChanges(s.changes)));
    },
    async tools(signal): Promise<SideTools> {
      const ws = useCodeStore.getState().workspace();
      const web = toolDefsFor({
        webSearch: true,
        hasProject: false,
        memory: false,
        hasSkills: false,
        github: false,
        hasFiles: false,
        buildMode: false,
        codeExecution: false,
        hasFoldedContext: false,
        subagents: false,
      }).filter((d) => WEB.has(d.function.name));
      const files = ws ? CODE_TOOL_DEFS.filter((d) => READS.has(d.function.name)) : [];
      const ctx = ws && { ws, shells: new ShellManager(() => ws, () => {}), seen: new SeenFiles(), memoryShown: new Set<string>() };
      return {
        defs: [...files, ...web],
        async run(name, args) {
          if (WEB.has(name) || !ctx) return executeTool(name, args, { signal, search: searchFromHere, fetchPage: readPage, noCards: true });
          const r = await runCodeTool(name, args, ctx);
          return { content: r.result, isError: r.isError, display: r.display };
        },
      };
    },
  };
}
