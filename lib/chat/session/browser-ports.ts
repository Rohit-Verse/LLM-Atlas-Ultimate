/**
 * The real stores behind `prepareTurn`'s ports, as the browser has them.
 *
 * Kept apart from `prepare-turn.ts` so that module stays importable in node
 * tests without dragging IndexedDB, Pyodide and the flags store along.
 */
import { pythonFor } from "@/lib/chat/exec/runtime";
import { pagePictures, wholeText } from "@/lib/chat/files/whole";
import { listMemoryFiles } from "@/lib/chat/memory-repo";
import { bindWorkspace } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { adoptFiles } from "@/lib/chat/workspace/sync";
import { readProjectFiles } from "@/lib/projects/actions";
import { codeOfProject } from "@/lib/projects/code-files";
import { webInChrome } from "@/lib/computer/chrome";
import { chromeIsOn, wantsTheWeb } from "@/lib/computer/store";
import { listEnabledSkills } from "@/lib/skills/registry";
import { featureAllowed } from "@/lib/store/entitlements-store";
import type { PrepareTurnPorts } from "./prepare-turn";

export const browserTurnPorts: PrepareTurnPorts = {
  subagentsAllowed: () => featureAllowed("chatSubagents"),
  inChrome: (asked) => chromeIsOn() && (wantsTheWeb(asked) || webInChrome()),
  adoptFiles,
  workspaceSnapshot,
  bindWorkspace,
  listMemoryFiles,
  listEnabledSkills,
  projectFiles: async (id) => {
    const [files, code] = await Promise.all([readProjectFiles(id), codeOfProject(id).catch(() => [])]);
    return { files, code };
  },
  pythonFor,
  wholeText,
  pagePictures,
};
