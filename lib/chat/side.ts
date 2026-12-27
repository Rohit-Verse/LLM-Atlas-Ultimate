import { executeTool, toolDefsFor, type ToolContext } from "@/lib/chat/tools";
import { isSubagentTool } from "@/lib/chat/subagent";
import { bindWorkspace } from "@/lib/chat/workspace/fs";
import { digestOf } from "@/lib/handoff/digest";
import { filesOfProject, type ProjectText } from "@/lib/projects/files";
import { readPage, searchFromHere } from "@/lib/research/client";
import type { SideTools, SideWork } from "@/lib/side/side-chat";
import { useChatStore } from "@/lib/store/chat-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";

/** What a side chat of a chat knows, and what it may look into: the chat's files, what was attached, its project, and the web. */
export function sideOfChat(chat: string, modelId: string, headers: Record<string, string>): SideWork {
  const messages = () => (useChatStore.getState().activeId === chat ? useChatStore.getState().messages : []);
  return {
    modelId,
    headers,
    about: () => digestOf(messages(), { most: 60_000, asked: 8_000, answered: 8_000 }),
    async tools(signal): Promise<SideTools> {
      const settings = useSettingsStore.getState();
      const project = useChatStore.getState().conversations.find((c) => c.id === chat)?.projectId;
      const attached: ProjectText[] = messages().flatMap((m) => (m.attachments ?? []).filter((a) => a.text && !a.pointed).map((a) => ({ name: a.name, text: a.text! })));
      const ofProject = project ? await filesOfProject(project).catch(() => []) : [];
      const projectFiles = [...attached, ...ofProject.map((f) => ({ name: f.name, text: f.text }))];
      const ctx: ToolContext = {
        signal,
        search: searchFromHere,
        fetchPage: readPage,
        projectFiles,
        conversationId: chat,
        githubToken: useKeysStore.getState().githubKey || undefined,
        workspace: (await bindWorkspace(chat)).files,
        readOnly: true,
        noCards: true,
      };
      return {
        defs: toolDefsFor({
          webSearch: settings.webSearch,
          hasProject: projectFiles.length > 0,
          memory: false,
          hasSkills: false,
          github: false,
          hasFiles: true,
          buildMode: false,
          codeExecution: false,
          hasFoldedContext: false,
          subagents: false,
        }).filter((d) => isSubagentTool(d.function.name)),
        run: (name, args) => executeTool(name, args, ctx),
      };
    },
  };
}
