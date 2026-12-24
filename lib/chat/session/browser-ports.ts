/**
 * The real stores behind `prepareTurn`'s ports, as the browser has them.
 *
 * Kept apart from `prepare-turn.ts` so that module stays importable in node
 * tests without dragging IndexedDB, Pyodide and the flags store along.
 */
import { createExecRuntime } from "@/lib/chat/exec/runtime";
import { listMemoryFiles } from "@/lib/chat/memory-repo";
import { resolveProjectContext } from "@/lib/chat/rag";
import { bindWorkspace } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { adoptFiles } from "@/lib/chat/workspace/sync";
import { listEnabledSkills } from "@/lib/skills/registry";
import { featureAllowed } from "@/lib/store/entitlements-store";
import { isEnabled } from "@/lib/store/flags-store";
import type { PrepareTurnPorts } from "./prepare-turn";

export const browserTurnPorts: PrepareTurnPorts = {
  flag: (name) => isEnabled(name),
  subagentsAllowed: () => featureAllowed("chatSubagents"),
  adoptFiles,
  workspaceSnapshot,
  bindWorkspace,
  listMemoryFiles,
  listEnabledSkills,
  resolveProjectContext,
  createExecRuntime,
};
