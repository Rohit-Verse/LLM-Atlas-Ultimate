"use client";

import { postSSE } from "@/lib/sse-client";
import { runAgentLoop, type LoopMessage, type WireEvent } from "@/lib/agent-core/loop";
import { withGate, type RunTool } from "@/lib/agent-core/gate";
import { createRecovery } from "@/lib/agent-core/recovery";
import { todayLine } from "@/lib/agent-core/today";
import { SourceBook } from "@/lib/agent-core/sources";
import type { MessagePart } from "@/lib/agent-core/types";
import { settleParts, snapshotParts } from "@/lib/chat/parts";
import { executeTool, toolDefsFor, type ToolAvailability } from "@/lib/chat/tools";
import type { SubagentTask, SubagentTurnState } from "@/lib/chat/subagent";
import { followSwaps } from "@/lib/agent-core/swap";
import { THINKING } from "@/lib/agent-core/thinking";
import { isQuick } from "@/lib/chat/quick";
import { answerIn } from "@/lib/language";
import { paidUsd } from "@/lib/chat/paid";
import { classify, isConcurrencySafeTool, needsApproval } from "@/lib/tools/spec";
import type { ToolDef } from "@/lib/router";
import type { WebSource } from "@/lib/chat/types";
import { atlasGraph } from "@/lib/graph/atlas-graph";
import { retrieveGraph, type GraphContext } from "@/lib/graph/retrieve";
import type { AtlasToolPorts } from "@/lib/tools/atlas";
import { allowedRoles } from "@/lib/orchestra/roles";
import { runAgents, finishRun, mergeOutcomes, type AgentTask, type OrchestraPorts } from "@/lib/orchestra/run";
import { startRun, type OrchestraRun } from "@/lib/orchestra/trace";

/**
 * One Ask Atlas turn: the dock on every workspace screen, and voice mode.
 *
 * Neither surface owns a conversation tree, an artifact panel or a workspace,
 * so neither runs chat's whole session; they run the same engine underneath it.
 * The loop is the agent core's (`runAgentLoop`), every tool call passes the
 * core's gate (`withGate`) — the order of deny, ask and run lives there, not
 * here — and the turn is recorded as ordered parts, so the dock shows its steps
 * with the same renderer chat uses.
 *
 * What is particular to this surface: retrieval from the knowledge graph before
 * the first token, a short system prompt about Atlas's own data, and the typed,
 * budgeted fan-out in `lib/orchestra/run.ts` behind `spawn_subagents`.
 *
 * Everything that touches the world is a parameter or `postSSE`, so the turn is
 * testable with a fake transport.
 */

export interface AskTurn {
  role: "user" | "assistant";
  content: string;
  /** The assistant's steps, in order. Absent on user turns. */
  parts?: MessagePart[];
}

export interface AskRequest {
  modelId: string;
  /** Models to move to when that one cannot answer, best first. */
  fallbackModels?: readonly string[];
  question: string;
  /** Prior turns, oldest first. Only their text is sent. */
  history?: readonly AskTurn[];
  /** What is on screen where the question was asked. */
  surface?: string;
  /** Extra system guidance, e.g. the voice-mode block. */
  systemExtra?: string;
  availability?: Partial<ToolAvailability>;
  atlas?: AtlasToolPorts;
  openRouterKey?: string;
  signal?: AbortSignal;
  /** Total the turn's own fan-out may spend, in USD. */
  subagentsBudgetUsd?: number;
}

export interface ApprovalRequest {
  /** The call's id, so a UI can show the prompt beside the step it belongs to. */
  callId: string;
  name: string;
  title: string;
  /** Raw JSON arguments, for review. */
  args: string;
}

export interface AskCallbacks {
  /** The whole answer so far, not the increment. */
  onText?: (text: string) => void;
  /** The turn's steps so far, as a copy safe to keep. */
  onParts?: (parts: MessagePart[]) => void;
  onGraph?: (context: GraphContext | null) => void;
  onSources?: (sources: WebSource[]) => void;
  /** `code` is `RouterError["code"]` when the router produced it. */
  onError?: (message: string, code?: string) => void;
  /** A fan-out started, progressed, or finished. */
  onRun?: (run: OrchestraRun) => void;
  /**
   * Approve a write or spend call before it runs. Absent means nobody can be
   * asked, so the call is refused: a surface with no way to ask has to fail
   * closed, not open.
   */
  requestApproval?: (req: ApprovalRequest) => Promise<boolean>;
}

export interface AskResult {
  content: string;
  parts: MessagePart[];
  sources: WebSource[];
  graph: GraphContext | null;
  rounds: number;
  errored: boolean;
  stoppedBy?: string;
  /** The fan-out this turn ran, if `spawn_subagents` was actually called. */
  run: OrchestraRun | null;
}

/**
 * The base instructions. Short on purpose: this surface answers questions about
 * Atlas from Atlas's own data, beside whatever the person is doing.
 */
export const ASK_SYSTEM = [
  "You are Atlas, answering from inside the LLM Atlas workspace.",
  "Answer from the tools and the retrieved facts, never from recollection about models,",
  "prices or benchmarks - the catalog changes weekly and your memory of it is wrong.",
  "Cite retrieved facts by their [n] markers. If nothing was retrieved, say so plainly",
  "rather than filling the gap.",
  "Be brief. This panel is narrow and sits beside whatever the person is actually doing.",
].join(" ");

const DEFAULT_AVAILABILITY: ToolAvailability = {
  webSearch: false,
  hasProject: false,
  memory: false,
  hasSkills: false,
  github: false,
  hasFiles: false,
  buildMode: false,
  codeExecution: false,
  hasFoldedContext: false,
  subagents: false,
  atlasTools: true,
};

/** How many tool rounds a panel turn may take. Lower than a build, on purpose. */
export const MAX_ASK_ROUNDS = 24;

/**
 * Ceiling on what one turn's `spawn_subagents` call may spend in total. A flat
 * allowance: the dock answers one question at a time and keeps no running
 * budget. Above `PARENT_HEADROOM_USD` (0.3) in `lib/chat/subagent.ts`, which the
 * shared tool checks before anything here runs.
 */
export const DEFAULT_ORCHESTRA_BUDGET_USD = 0.5;

/** The gate for this surface: write and spend calls ask, everything else runs. */
function gated(run: RunTool, cb: AskCallbacks, signal?: AbortSignal): RunTool {
  return withGate(run, {
    decide: (name) => (needsApproval(name) ? "ask" : "allow"),
    requestApproval: cb.requestApproval
      ? (name, args, callId) => cb.requestApproval!({ callId, name, title: classify(name).title, args })
      : undefined,
    signal,
  });
}

export async function runAskTurn(req: AskRequest, cb: AskCallbacks = {}): Promise<AskResult> {
  // Retrieval before the first token, as chat does it: the model should never
  // have to ask for facts that were already available.
  const book = new SourceBook();
  const cite = (s: WebSource) => book.number(s);
  const context = retrieveGraph(atlasGraph(), req.question, { cite });
  cb.onGraph?.(context);

  const availability: ToolAvailability = { ...DEFAULT_AVAILABILITY, ...req.availability };
  const offeredToolNames = toolDefsFor(availability).map((t) => t.function.name);
  // A role only narrows what the turn already offers, so the fan-out is safe to
  // offer as soon as one role has a tool to use.
  const roles = allowedRoles(offeredToolNames, false);
  availability.subagents = roles.length > 0;
  const tools: ToolDef[] = toolDefsFor(availability);

  const recovery = (signal?: AbortSignal) =>
    createRecovery({
      modelId: req.modelId,
      signal: signal ?? new AbortController().signal,
      fallbacks: () => req.fallbackModels ?? [],
    });
  const model = recovery(req.signal);
  const thinkingTokens = isQuick(req.question, (req.history ?? []).slice(-3).map((t) => t.content)) ? THINKING.none : THINKING.step;
  const post = (modelId: string, msgs: LoopMessage[], toolDefs: ToolDef[] | undefined, signal?: AbortSignal) =>
    postSSE<WireEvent>(
      "/api/v1/router/chat",
      { modelId, messages: msgs, tools: toolDefs, freeSwap: true, thinkingTokens },
      signal,
      req.openRouterKey ? { "x-openrouter-key": req.openRouterKey } : undefined,
    );

  const subagentTurn: SubagentTurnState = { calls: 0, agents: 0 };
  const budgetUsd = req.subagentsBudgetUsd ?? DEFAULT_ORCHESTRA_BUDGET_USD;
  let run: OrchestraRun = startRun(
    typeof crypto !== "undefined" ? crypto.randomUUID() : `run-${Date.now()}`,
    "dock",
    req.question,
  );

  const runOneAgent: OrchestraPorts["runAgent"] = async ({ task, role, tools: allowedNames, maxUsd, maxRounds, signal, onEvent }) => {
    let spentUsd = 0;
    const agentModel = recovery(signal);
    const follow = followSwaps(agentModel);
    // Through the same gate as the outer turn: a sub-agent cannot reach a
    // write or spend tool without the same approval.
    const runTool = gated(
      (name, args) => {
        onEvent?.("tool_call", name);
        return executeTool(name, args, { signal, cite, atlas: req.atlas });
      },
      cb,
      signal,
    );
    const result = await runAgentLoop(
      [
        { role: "system", content: `${role.prompt}\n\n${todayLine()}` },
        { role: "user", content: task.instruction },
      ],
      {
        toolDefs: tools.filter((t) => allowedNames.includes(t.function.name)),
        maxRounds,
        stream: (msgs, toolDefs) => post(agentModel.modelId, msgs, toolDefs, signal),
        recover: agentModel.recover,
        maxNudges: 1,
        runTool,
        isConcurrencySafe: (name) => isConcurrencySafeTool(name),
        // Withheld once this agent's share is spent, rather than aborted: the
        // loop's final-round rule still lets it answer with what it found.
        shouldStop: () => (spentUsd >= maxUsd ? { reason: "budget", message: "Sub-agent budget reached." } : null),
        signal,
      },
      (ev) => {
        follow(ev);
        if (ev.type === "usage") spentUsd += paidUsd(agentModel.modelId, ev.promptTokens, ev.completionTokens, ev.imageTokens);
      },
    );
    return { report: result.content || "(no report)", spentUsd };
  };

  const spawnSubagents = async (tasks: SubagentTask[]) => {
    const agentTasks: AgentTask[] = tasks.map((t, i) => ({
      id: typeof crypto !== "undefined" ? crypto.randomUUID() : `agent-${Date.now()}-${i}`,
      role: roles[i % roles.length].id,
      title: t.title,
      instruction: t.instruction,
    }));
    const result = await runAgents(run, agentTasks, {
      runAgent: runOneAgent,
      availableTools: offeredToolNames,
      budgetUsd,
      signal: req.signal,
      onRun: (r) => {
        run = r;
        cb.onRun?.(r);
      },
    });
    run = finishRun(run, result);
    cb.onRun?.(run);
    return { content: mergeOutcomes(result.outcomes), sources: [] };
  };

  const system = [
    ASK_SYSTEM,
    todayLine(),
    req.surface ? `The person is looking at: ${req.surface}` : "",
    req.systemExtra ?? "",
    context?.text ?? "",
    answerIn(req.question),
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages: LoopMessage[] = [
    { role: "system", content: system },
    ...(req.history ?? []).map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: req.question },
  ];

  const parts: MessagePart[] = [];
  let paintedLength = -1;
  const paintParts = () => {
    paintedLength = parts.length;
    cb.onParts?.(snapshotParts(parts));
  };

  const follow = followSwaps(model);
  let result: Awaited<ReturnType<typeof runAgentLoop>>;
  try {
    result = await runAgentLoop(
      messages,
      {
        toolDefs: tools,
        maxRounds: MAX_ASK_ROUNDS,
        stream: (msgs, toolDefs) => post(model.modelId, msgs, toolDefs, req.signal),
        recover: model.recover,
        maxNudges: 1,
        runTool: gated(
          (name, args) =>
            executeTool(name, args, {
              signal: req.signal,
              cite,
              atlas: req.atlas,
              spawnSubagents,
              subagentTurn,
              subagentHeadroomUsd: budgetUsd,
            }),
          cb,
          req.signal,
        ),
        isConcurrencySafe: (name) => isConcurrencySafeTool(name),
        signal: req.signal,
        sources: book,
        parts,
      },
      (ev) => {
        follow(ev);
        switch (ev.type) {
          case "text":
            cb.onText?.(ev.content);
            // A new text part closes the thinking before it (its duration is
            // set then), so it is repainted once, not on every token.
            if (parts.length !== paintedLength) paintParts();
            break;
          case "text_reset":
            cb.onText?.("");
            break;
          case "thinking":
          case "tool_call":
          case "tool_start":
          case "tool_result":
            paintParts();
            break;
          case "sources":
            cb.onSources?.(ev.sources);
            break;
          case "error":
            cb.onError?.(ev.message, ev.code);
            break;
          default:
            break;
        }
      },
    );
  } finally {
    // The last word on the steps: a call cut off by Stop or an error must not
    // keep spinning under a finished answer.
    cb.onParts?.(settleParts(parts));
  }

  return {
    content: result.content,
    parts: snapshotParts(result.parts),
    sources: [...book.list],
    graph: context,
    rounds: result.rounds,
    errored: result.errored,
    stoppedBy: result.stoppedBy,
    run: subagentTurn.calls > 0 ? run : null,
  };
}
