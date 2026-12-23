/**
 * One artifact-repair attempt: a second tool loop over the same thread.
 *
 * Moved out of the chat component, where it was a 240-line closure. It is
 * deliberately not a new message. The prompt is
 * `[…history, assistant reply, user: instruction]`, the same shape the manual
 * "Fix these" button produces, but the instruction never lands in the
 * transcript and the reply replaces the artifact rather than appending to the
 * conversation.
 */
import type { ArtifactType } from "@/components/chat/artifact-panel";
import { getModelById } from "@/lib/catalog";
import { recordVersion, renameArtifact, softDeleteArtifact } from "@/lib/chat/artifact-repo";
import {
  listArtifactsForConversation,
  listVersions,
  DEFAULT_PATH,
} from "@/lib/chat/artifact-repo";
import { extractArtifactMatches, kindAndLangForPath } from "@/lib/chat/artifact-extract";
import { BuildBudget, REPAIR_LIMITS } from "@/lib/chat/build-budget";
import { applyFold, type FoldSummary } from "@/lib/chat/compact";
import { outputBudget } from "@/lib/chat/continuation";
import { messageCostUsd } from "@/lib/chat/cost";
import { classifyRound } from "@/lib/chat/progress";
import { runAgentLoop, type LoopMessage } from "@/lib/agent-core/loop";
import { snapshotEvents } from "@/lib/agent-core/snapshots";
import { executeTool, toolDefsFor } from "@/lib/chat/tools";
import type { ChatMessage } from "@/lib/chat/types";
import { buildRequest } from "./prepare-turn";
import type { ChatPost } from "./tool-runner";

export interface RepairTurnInput {
  asstId: string;
  modelId: string;
  convId: string;
  /** The build's entry file, the one verification ran. */
  entry: string;
  instruction: string;
  /** The conversation's active path, read when the attempt starts. */
  path: ChatMessage[];
  foldSummary: FoldSummary | null;
  system: string;
  signal: AbortSignal;
  turnActions: boolean;
}

export interface RepairTurnPorts {
  post: ChatPost;
  /** A version was written or a file moved; re-read the artifact list. */
  onArtifactChanged: () => void;
  /** The file on screen moved or went away. */
  onSelectPath: (path: string | null) => void;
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

export async function runRepairTurn(
  i: RepairTurnInput,
  ports: RepairTurnPorts,
): Promise<RepairTurnResult> {
  const { asstId, modelId, convId, entry } = i;
  const before = i.path.find((m) => m.id === asstId)?.content ?? "";

  // The artifact as it stands right now, read from storage rather than from
  // component state, so the `artifact` tool patches the version that just
  // failed verification instead of whatever the panel last rendered.
  let current: { code: string; title: string; lang: string; kind: ArtifactType } | null = null;
  // The build's other files, so a repair can read the module that actually
  // threw rather than only the entry. An error in `src/Nav.jsx` surfaces at the
  // entry, and patching the entry to fix it is guesswork.
  let currentFiles: { path: string; code: string; lang: string }[] = [];
  try {
    const stored = await listArtifactsForConversation(convId);
    const rec = stored.find((a) => (a.path ?? DEFAULT_PATH) === entry) ?? stored[0];
    const versions = rec ? await listVersions(rec.id) : [];
    const newest = versions[versions.length - 1];
    if (rec && newest) {
      current = { code: newest.code, title: newest.title, lang: newest.lang, kind: newest.kind };
    }
    currentFiles = (
      await Promise.all(
        stored.map(async (a) => {
          const vs = await listVersions(a.id);
          const v = vs[vs.length - 1];
          return v ? { path: a.path ?? DEFAULT_PATH, code: v.code, lang: v.lang } : null;
        }),
      )
    ).filter((f): f is { path: string; code: string; lang: string } => f != null);
  } catch {
    /* the tool simply goes unoffered; the fence path still works */
  }

  const budget = new BuildBudget(REPAIR_LIMITS);
  const history = applyFold(i.path, i.foldSummary);
  const messages = [
    ...buildRequest(history, modelId, i.system, undefined, i.turnActions),
    { role: "user" as const, content: i.instruction },
  ];

  let errored = false;
  let spentUsd = 0;
  let text = "";
  let toolWrote = false;

  try {
    const outcome = await runAgentLoop(
      messages as LoopMessage[],
      {
        stream: (msgs, toolDefs) =>
          ports.post({
            modelId,
            messages: msgs,
            maxTokens: outputBudget(getModelById(modelId)?.maxOutput, budget.limits.outputCeiling),
            ...(toolDefs?.length ? { tools: toolDefs } : {}),
          }),
        runTool: (name, args) =>
          executeTool(name, args, {
            signal: i.signal,
            conversationId: convId,
            artifact: current
              ? {
                  code: current.code,
                  title: current.title,
                  lang: current.lang,
                  path: entry,
                  files: currentFiles,
                }
              : undefined,
            writeArtifact: async (code, path) => {
              if (!current) return;
              const target = path ?? entry;
              const sibling = currentFiles.find((f) => f.path === target);
              await recordVersion({
                conversationId: convId,
                path: target,
                kind: path ? kindAndLangForPath(path).kind : current.kind,
                // The sibling's own language wins when it has one: it came from
                // the fence that created the file, which knew more than the
                // extension does.
                lang: sibling?.lang ?? (path ? kindAndLangForPath(path).lang : current.lang),
                title: path ?? current.title,
                code,
              });
              ports.onArtifactChanged();
            },
            // Offered in the repair round too: a build that fails because a
            // module was written to the wrong path is fixed by moving it, not
            // by patching around it.
            moveArtifact: async (from, to) => {
              const result = to
                ? await renameArtifact(convId, from, to)
                : await softDeleteArtifact(convId, from);
              if (result.ok) {
                ports.onSelectPath(to ?? null);
                ports.onArtifactChanged();
              }
              return result.ok
                ? { ok: true as const }
                : { ok: false as const, reason: result.reason };
            },
          }),
        // Only the artifact tool. A repair round has one job, and offering
        // search or the workspace invites it to spend the user's money on
        // something else.
        toolDefs: toolDefsFor({
          webSearch: false,
          hasProject: false,
          memory: false,
          hasSkills: false,
          github: false,
          codeExecution: false,
          hasArtifact: !!current,
          buildMode: false,
          subagents: false,
          hasFoldedContext: false,
        }),
        maxRounds: budget.limits.maxRounds,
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
        onRoundComplete: (calls) => {
          // A repair that did not write is a repair that did not happen, so
          // this is a strict write check: an `artifact read` is informative to
          // the model and useless here.
          if (
            calls.some(
              (c) => c.name === "artifact" && !/"command"\s*:\s*"read"/.test(c.arguments ?? ""),
            )
          ) {
            toolWrote = true;
          }
          budget.completeRound(classifyRound(calls));
        },
        onError: () => {
          errored = true;
        },
      }),
    );
    text = outcome.content || text;
  } catch {
    return { artifactChanged: false, spentUsd, errored: true };
  }

  if (errored) return { artifactChanged: false, spentUsd, errored: true };

  // Two ways a model returns a fix, and both have to work: the `artifact` tool
  // (which already wrote its own version) or a fence in the reply.
  let changed = toolWrote;
  const match = extractArtifactMatches(text).find((a) => a.complete !== false && a.code.trim());
  const original = extractArtifactMatches(before).find((a) => a.complete !== false);
  if (match && match.code.trim() !== (original?.code.trim() ?? "")) {
    try {
      await recordVersion({
        conversationId: convId,
        // No messageId: with one, `recordVersion` updates the same-turn version
        // in place and the broken original is lost, taking Diff and Revert
        // with it. Without one, the fix is appended as a new version.
        messageId: undefined,
        // The known path, never `match.path`: a reply that dropped the `path=`
        // attribute would otherwise be filed as a competing artifact.
        path: entry,
        kind: match.type,
        lang: match.lang,
        title: match.title,
        code: match.code,
      });
      changed = true;
      ports.onArtifactChanged();
    } catch {
      /* the version history is additive; a failed write is not a repair */
    }

    // Keep the transcript honest: splice the new code into the fence that is
    // already there, by source range, so the surrounding prose survives
    // byte-for-byte and the bubble does not show superseded code.
    if (original) {
      ports.patchMessage(asstId, {
        content:
          before.slice(0, original.start) +
          `\`\`\`${match.lang}${match.path ? ` path="${match.path}"` : ""}\n${match.code}\n\`\`\`` +
          before.slice(original.end),
      });
    }
  }

  return { artifactChanged: changed, spentUsd, errored: false };
}
