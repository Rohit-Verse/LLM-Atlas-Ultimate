/**
 * One try at mending what a reply made: a second tool loop over the same thread.
 *
 * Deliberately not a new message. The request is `[…history, reply, user:
 * instruction]`, the same shape as asking for the fix by hand, but the
 * instruction never lands in the conversation, and what comes back changes the
 * files instead of adding to it.
 */
import type { AgentBrowser } from "@/lib/browser/agent";
import { isBrowserTool } from "@/lib/browser/tools";
import { getModelById } from "@/lib/catalog";
import { runAgentLoop, type LoopMessage } from "@/lib/agent-core/loop";
import { snapshotEvents } from "@/lib/agent-core/snapshots";
import { filesIn, replaceFiles } from "@/lib/chat/artifact-extract";
import { BuildBudget, REPAIR_LIMITS } from "@/lib/chat/build-budget";
import { applyFold, type FoldSummary } from "@/lib/chat/compact";
import { THINKING } from "@/lib/agent-core/thinking";
import { outputBudget } from "@/lib/chat/continuation";
import { messageCostUsd } from "@/lib/chat/cost";
import { fileKind } from "@/lib/chat/file-kinds";
import { classifyRound } from "@/lib/chat/progress";
import { executeTool, toolDefsFor } from "@/lib/chat/tools";
import type { ChatMessage } from "@/lib/chat/types";
import { openFileContext, withoutOldCode } from "@/lib/chat/workspace/context";
import { bindWorkspace, toRelativePath, toWorkspacePath } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { keepVersions } from "@/lib/chat/workspace/sync";
import { buildRequest } from "./prepare-turn";
import type { ChatPost } from "./tool-runner";

export interface RepairTurnInput {
  asstId: string;
  modelId: string;
  convId: string;
  /** The file that was run. */
  entry: string;
  instruction: string;
  /** The conversation's active path, read when the attempt starts. */
  path: ChatMessage[];
  /** The messages of lines that were left. */
  left?: ReadonlySet<string>;
  foldSummary: FoldSummary | null;
  system: string;
  signal: AbortSignal;
}

export interface RepairTurnPorts {
  post: ChatPost;
  onFilesChanged: () => void;
  /** For looking at what is broken, and at the mended page. */
  browser?: AgentBrowser;
  /** What a request cost the person. The list price unless told otherwise. */
  costOf?: typeof messageCostUsd;
  /** Rewrite the reply's own text, to keep the transcript in step with the fix. */
  patchMessage: (id: string, patch: Partial<ChatMessage>) => void;
}

export interface RepairTurnResult {
  artifactChanged: boolean;
  spentUsd: number;
  errored: boolean;
}

/** Only the files, and the page they make. This round has one job, and offering search invites it to spend money on something else. */
const TOOLS = toolDefsFor({
  webSearch: false,
  hasProject: false,
  memory: false,
  hasSkills: false,
  github: false,
  codeExecution: false,
  hasFiles: true,
  buildMode: false,
  subagents: false,
  hasFoldedContext: false,
  browser: true,
});

export async function runRepairTurn(i: RepairTurnInput, ports: RepairTurnPorts): Promise<RepairTurnResult> {
  const { asstId, modelId, convId, entry } = i;
  const stores = await bindWorkspace(convId);
  const { files } = await workspaceSnapshot(convId);
  const history = withoutOldCode(applyFold(i.path, i.foldSummary), files);
  const system = [i.system, openFileContext(files, entry, history)].filter(Boolean).join("\n\n");
  const budget = new BuildBudget(REPAIR_LIMITS);

  let errored = false;
  let spentUsd = 0;
  let text = "";
  try {
    const outcome = await runAgentLoop(
      [...buildRequest(history, modelId, { system }), { role: "user" as const, content: i.instruction }] as LoopMessage[],
      {
        stream: (msgs, toolDefs) =>
          ports.post({
            modelId,
            messages: msgs,
            thinkingTokens: THINKING.building,
            maxTokens: outputBudget(getModelById(modelId)?.maxOutput, budget.limits.outputCeiling),
            ...(toolDefs?.length ? { tools: toolDefs } : {}),
          }),
        runTool: (name, args) => executeTool(name, args, { signal: i.signal, conversationId: convId, workspace: stores.files, browser: ports.browser }),
        toolDefs: ports.browser ? TOOLS : TOOLS.filter((d) => !isBrowserTool(d.function.name)),
        maxRounds: budget.limits.maxRounds,
        maxNudges: 1,
        maxContinuations: budget.limits.maxContinuations,
        shouldStop: () => budget.stop(),
      },
      snapshotEvents({
        onText: (t) => {
          text = t;
        },
        onUsage: (u) => {
          const spent = (ports.costOf ?? messageCostUsd)(modelId, u.promptTokens, u.completionTokens, u.imageTokens);
          if (spent) {
            spentUsd += spent;
            budget.chargeUsd(spent);
          }
        },
        onRoundComplete: (calls) => budget.completeRound(classifyRound(calls)),
        onError: () => {
          errored = true;
        },
      }),
    );
    text = outcome.content || text;
  } catch {
    errored = true;
  }

  // A model may also answer with the whole file. One that names no file it could
  // mean, means the page that was tried: filed beside it, it would mend nothing.
  const have = new Set(files.map((f) => toRelativePath(f.path)));
  for (const f of errored ? [] : filesIn(text)) {
    if (f.complete === false || !f.code.trim()) continue;
    const at = toWorkspacePath(have.has(f.path) || f.type !== fileKind(entry).kind ? f.path : entry);
    if (at) await stores.files.write(at, f.code);
  }

  // Not under the reply's own id: that would write over the version it mends.
  const changed = await keepVersions(convId, undefined, i.left);
  if (changed.length) {
    ports.onFilesChanged();
    // The reply shows no code, but the next request reads it, and so does a
    // device that has only the messages.
    const now = new Map((await workspaceSnapshot(convId)).files.map((f) => [toRelativePath(f.path), f.content]));
    const before = i.path.find((m) => m.id === asstId)?.content ?? "";
    const after = replaceFiles(before, (f) => {
      const code = changed.includes(f.path) ? now.get(f.path) : undefined;
      if (code === undefined || f.complete === false) return null;
      const opening = before.slice(f.start, before.indexOf("\n", f.start));
      return `${opening}\n${code}\n${/^[`~]+/.exec(opening)?.[0] ?? "```"}`;
    });
    if (after !== before) ports.patchMessage(asstId, { content: after });
  }
  return { artifactChanged: changed.length > 0, spentUsd, errored };
}
