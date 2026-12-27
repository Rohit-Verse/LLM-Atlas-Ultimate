/**
 * How a chat turn runs a tool.
 *
 * Until now this was a 200-line closure inside `streamInto`: the approval gate,
 * the sub-agent fan-out, where an interpreter's output file lands, which tools a
 * loaded skill still allows, and the connector bridge. It now takes what it
 * needs as arguments and reports what it changed through a small `host`
 * interface, so the component only has to repaint.
 *
 * Approval goes through `withGate` from the agent core — the same gate Code
 * uses — so the order of deny, ask and run is no longer written twice.
 */
import { withGate, type ApprovalAnswer } from "@/lib/agent-core/gate";
import { createRecovery } from "@/lib/agent-core/recovery";
import { todayLine } from "@/lib/agent-core/today";
import { THINKING } from "@/lib/agent-core/thinking";
import type { AgentToolResult } from "@/lib/agent-core/types";
import { getModelById } from "@/lib/catalog";
import { BuildBudget } from "@/lib/chat/build-budget";
import { outputBudget } from "@/lib/chat/continuation";
import { lexicalEmbedder } from "@/lib/chat/embed";
import type { ExecFile } from "@/lib/chat/exec/runtime";
import { mimeForPath, removeBlob, writeBlob } from "@/lib/chat/files/blob-repo";
import type { FileAtHand } from "@/lib/chat/files/at-hand";
import { filesOfChat } from "@/lib/chat/files/chat-files";
import { keepMade } from "@/lib/chat/files/keep-made";
import {
  encodeSubagentProgress,
  isSubagentTool,
  runSubagents,
  subagentPrompt,
  SUBAGENT_LIMITS,
  type SubagentOutcome,
  type SubagentTask,
  type SubagentTurnState,
} from "@/lib/chat/subagent";
import { runAgentLoop, type LoopMessage, type WireEvent } from "@/lib/agent-core/loop";
import { executeTool, toolDefsFor, type ToolContext, type ToolResult } from "@/lib/chat/tools";
import { bindWorkspace } from "@/lib/chat/workspace/fs";
import { runMcpTool } from "@/lib/mcp/bridge";
import { callConnectorTool } from "@/lib/mcp/client";
import { formatArgsForReview, type PendingApproval } from "@/lib/mcp/approval";
import type { Connector } from "@/lib/mcp/registry";
import type { ToolDef } from "@/lib/router";
import type { WebSource } from "@/lib/chat/types";
import type { AtlasToolPorts } from "@/lib/tools/atlas";
import {
  decideToolApproval,
  describePending,
  gatedInChat,
  type ApprovalPolicy,
} from "@/lib/tools/policy";
import { STOPPED_BY_PERSON, orStopped, type Job, type JobHandle } from "@/lib/work/jobs";
import type { PlanGate } from "./plan-first";
import type { PreparedTurn } from "./prepare-turn";

/** The first line of a script that says something. */
function scriptTitle(args: string): string {
  try {
    const lines = String((JSON.parse(args) as { code?: unknown }).code ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
    return (lines.find((l) => !/^(import|from)\s/.test(l)) ?? lines[0] ?? "Python").replace(/^#+\s*/, "").slice(0, 80);
  } catch {
    return "Python";
  }
}

/** One request to the router. The host binds the URL, signal and key headers. */
export type ChatPost = (body: Record<string, unknown>) => AsyncIterable<WireEvent>;

/** What a tool changed, reported so the host can repaint. Every member optional. */
export interface ChatToolHost {
  /** A produced binary was saved to the blob store. */
  onBlobWritten?: (file: { path: string; size: number; mime: string }) => void;
  onWorkspaceChanged?: () => void;
  onToolProgress?: (callId: string, chunk: string) => void;
  /** Show it among the work that goes on, where it can be stopped by itself. */
  startJob?: (what: Pick<Job, "kind" | "title">) => JobHandle;
  /** Put a question to the user; resolves with their answer ("" if none). */
  askUser?: ToolContext["askUser"];
  /** The model rewrote its checklist. */
  onTodos?: ToolContext["onTodos"];
}

/** The stores a tool reaches. Real ones by default; tests stand them in. */
export interface ChatToolPorts {
  executeTool: typeof executeTool;
  filesOfChat: typeof filesOfChat;
  bindWorkspace: typeof bindWorkspace;
  writeBlob: typeof writeBlob;
  removeBlob: typeof removeBlob;
  callConnectorTool: typeof callConnectorTool;
}

const REAL_PORTS: ChatToolPorts = {
  executeTool,
  filesOfChat,
  bindWorkspace,
  writeBlob,
  removeBlob,
  callConnectorTool,
};

export interface ChatToolRunnerOptions {
  modelId: string;
  /** "" when there is no conversation. */
  conversationId: string;
  /** The reply being written, which is what a file made now belongs to. */
  asstId?: string;
  signal: AbortSignal;
  turn: Pick<PreparedTurn, "buildMode" | "stores" | "budget" | "exec" | "foldedContext" | "cited" | "attached"> & Partial<Pick<PreparedTurn, "atHand" | "left" | "projectTexts" | "projectFiles" | "pageOf">>;
  settings: { webSearch: boolean; memory: boolean; github: boolean };
  githubToken?: string;
  connectors: Connector[];
  /** Read at call time: the ports can arrive after the turn has started. */
  atlas: () => AtlasToolPorts | undefined;
  search: ToolContext["search"];
  /** Read a web page through the guarded route. */
  fetchPage?: ToolContext["fetchPage"];
  post: ChatPost;
  costOf: (usage: { promptTokens?: number; completionTokens?: number; imageTokens?: number }) => number;
  /** Models a sub-agent may move to when its own cannot answer. */
  fallbackModels?: (modelId: string) => readonly string[];
  /** Read at call time, so a rule changed mid-turn applies to the next call. */
  toolPolicy: () => ApprovalPolicy;
  requestApproval: (pending: PendingApproval) => Promise<ApprovalAnswer>;
  /** The browser Atlas uses itself, for what this chat has made. */
  browser?: ToolContext["browser"];
  /** The turn shows a plan first. Until it is approved, only looking is allowed. */
  plan?: PlanGate;
  host?: ChatToolHost;
  ports?: Partial<ChatToolPorts>;
}

export interface ChatToolRunner {
  runTool: (name: string, args: string, callId: string) => Promise<ToolResult>;
  /** The fan-out counter, shared by every `spawn_subagents` call this turn. */
  subagentTurn: SubagentTurnState;
}

export function makeChatToolRunner(opts: ChatToolRunnerOptions): ChatToolRunner {
  const ports = { ...REAL_PORTS, ...opts.ports };
  const { turn, signal, conversationId, host = {}, plan } = opts;
  // One count for the turn and the sub-agents in it: a report's "[4]" is the answer's "[4]".
  const cite = (s: WebSource) => turn.cited.number(s);
  const projectFiles = turn.projectTexts;
  // What a person takes to answer is not charged to the turn's clock.
  const askUser = host.askUser && ((q: Parameters<NonNullable<ToolContext["askUser"]>>[0]) => turn.budget.outside(() => host.askUser!(q)));
  const requestApproval = (p: PendingApproval) => turn.budget.outside(() => opts.requestApproval(p));

  // A skill's `allowed-tools` applies from the moment it loads until the turn
  // ends. Plain state, because the very next call has to see it.
  let activeSkillTools: string[] | undefined;
  const subagentTurn: SubagentTurnState = { calls: 0, agents: 0 };

  /**
   * One read-only sub-agent: a core loop over the restricted toolset, with
   * its own small budget, paid for out of the parent's.
   */
  const runOneSubagent = async (task: SubagentTask): Promise<SubagentOutcome> => {
    const job = host.startJob?.({ kind: "helper", title: task.title });
    try {
      const out = await orStopped(job?.signal ?? signal, helper(task, job));
      job?.end("done", out.report);
      return out;
    } catch (e) {
      if (job?.stopped() && !signal.aborted) throw new Error(STOPPED_BY_PERSON);
      job?.end("failed", (e as Error).message);
      throw e;
    }
  };

  const helper = async (task: SubagentTask, job?: JobHandle): Promise<SubagentOutcome> => {
    const stop = job?.signal ?? signal;
    let looked = 0;
    const agentBudget = new BuildBudget({
      ...turn.budget.limits,
      maxRounds: SUBAGENT_LIMITS.maxRounds,
      maxUsd: SUBAGENT_LIMITS.maxUsd,
      maxMs: SUBAGENT_LIMITS.maxMs,
      maxContinuations: 0,
    });
    let spent = 0;
    const model = createRecovery({ modelId: opts.modelId, signal: stop, fallbacks: () => opts.fallbackModels?.(opts.modelId) ?? [] });
    const result = await runAgentLoop(
      [
        { role: "system", content: `${subagentPrompt(task)}\n\n${todayLine()}` },
        { role: "user", content: task.instruction },
      ],
      {
        stream: (messages, toolDefs) =>
          opts.post({
            modelId: model.modelId,
            messages,
            thinkingTokens: THINKING.step,
            maxTokens: outputBudget(getModelById(model.modelId)?.maxOutput, 8_000),
            ...(toolDefs?.length ? { tools: toolDefs } : {}),
          }),
        // Read-only by omission: no exec, no memory store and no connectors are
        // passed, so no prompt can reach them. The files are the one exception,
        // and `readOnly` is enforced by the tool itself.
        runTool: (name, rawArgs) => {
          job?.update({ note: `Step ${++looked}, ${name.replace(/_/g, " ")}` });
          return ports.executeTool(name, rawArgs, {
            signal: stop,
            cite,
            search: opts.search,
            fetchPage: opts.fetchPage,
            projectFiles,
            conversationId: conversationId || undefined,
            embed: lexicalEmbedder,
            githubToken: opts.githubToken,
            workspace: turn.stores?.files,
            readOnly: true,
          });
        },
        toolDefs: toolDefsFor({
          webSearch: opts.settings.webSearch,
          hasProject: !!projectFiles?.length,
          memory: opts.settings.memory,
          hasSkills: false,
          github: opts.settings.github,
          hasFiles: !!turn.stores,
          buildMode: false,
          codeExecution: false,
          hasFoldedContext: turn.foldedContext,
          // Absent from its own toolset: depth is structurally 1.
          subagents: false,
        }).filter((d) => isSubagentTool(d.function.name)),
        maxRounds: SUBAGENT_LIMITS.maxRounds,
        maxContinuations: 0,
        recover: model.recover,
        maxNudges: 1,
        sources: turn.cited,
        signal: stop,
        shouldStop: () => agentBudget.stop(),
      },
      (ev) => {
        if (ev.type !== "usage") return;
        const cost = opts.costOf(ev);
        spent += cost;
        job?.update({ costUsd: spent });
        agentBudget.chargeUsd(cost);
      },
    );
    return {
      report: result.content,
      spentUsd: spent,
      rounds: result.rounds,
      stopReason: result.stoppedBy,
    };
  };

  /** What a script made in this turn, which no message says yet. */
  const madeNow = new Map<string, FileAtHand>();

  /** Where an interpreter's output file lands depends on what it is. */
  const onExecFile = async (file: ExecFile) => {
    if (!conversationId) throw new Error("there is no chat to keep it in");
    const stores = turn.stores ?? (await ports.bindWorkspace(conversationId));
    const { size, texts } = await keepMade(conversationId, file, { files: stores.files, writeBlob: ports.writeBlob, removeBlob: ports.removeBlob }, opts.asstId);
    if (texts) host.onWorkspaceChanged?.();
    if (size === null) return void madeNow.delete(file.path);
    madeNow.set(file.path, { path: file.path, size });
    host.onBlobWritten?.({ path: file.path, size, mime: mimeForPath(file.path) });
  };

  /** A script can take minutes, so it is one of the things that can be stopped by themselves. */
  const run = async (name: string, args: string, callId: string): Promise<AgentToolResult> => {
    const job = name === "run_python" ? host.startJob?.({ kind: "script", title: scriptTitle(args) }) : undefined;
    if (!job) return execute(name, args, callId, signal);
    try {
      const r = await orStopped(job.signal, execute(name, args, callId, job.signal, job.print));
      job.end(r.isError ? "failed" : "done", r.content);
      return r;
    } catch (e) {
      if (job.stopped() && !signal.aborted) return { content: STOPPED_BY_PERSON, isError: true, display: "stopped" };
      job.end("failed", (e as Error).message);
      throw e;
    }
  };

  const execute = async (name: string, args: string, callId: string, stop: AbortSignal, print?: (text: string) => void): Promise<AgentToolResult> =>
    ports.executeTool(name, args, {
      signal: stop,
      cite,
      noCards: turn.buildMode,
      browser: opts.browser,
      atlas: opts.atlas(),
      search: opts.search,
      fetchPage: opts.fetchPage,
      askUser,
      proposePlan: plan && ((text) => turn.budget.outside(() => plan.propose(text))),
      onTodos: host.onTodos,
      exec: turn.exec,
      // Read at call time: a file written last round should be in the
      // interpreter's working directory this round.
      execMount: async () => {
        const own = conversationId ? await ports.filesOfChat(conversationId, turn.attached, turn.left) : [];
        const names = new Set(own.map((f) => f.path));
        return [...(turn.projectFiles ?? []).filter((f) => !names.has(f.path)), ...own];
      },
      onExecFile,
      onToolProgress: (chunk) => {
        print?.(chunk);
        host.onToolProgress?.(callId, chunk);
      },
      subagentTurn,
      // What the build has left, so a fan-out it cannot afford is refused.
      subagentHeadroomUsd: turn.budget.limits.maxUsd - turn.budget.spentUsd,
      spawnSubagents: async (tasks) => {
        const out = await runSubagents(tasks, {
          signal,
          runOne: runOneSubagent,
          // Charged as each agent settles, so the meter never lags the spend.
          charge: (usd) => turn.budget.chargeUsd(usd),
          onProgress: (agents) => host.onToolProgress?.(callId, encodeSubagentProgress(agents)),
        });
        return { content: out.content };
      },
      projectFiles,
      pageOf: turn.pageOf,
      conversationId: conversationId || undefined,
      embed: lexicalEmbedder,
      githubToken: opts.githubToken,
      // Bound to this conversation before the tool sees it.
      workspace: turn.stores?.files,
      filesBeside: () => (turn.exec ? [...(turn.atHand ?? []).filter((f) => !madeNow.has(f.path)), ...madeNow.values()] : []),
      // The checklist of an ordinary answer goes no further than the answer.
      tasks: turn.buildMode ? turn.stores?.ledger : undefined,
      onWorkspaceChanged: host.onWorkspaceChanged,
      allowedTools: activeSkillTools,
      onSkillLoaded: (s) => {
        activeSkillTools = s.allowedTools;
      },
      runMcpTool: (toolName, toolArgs) =>
        runMcpTool(toolName, toolArgs, {
          connectors: opts.connectors,
          requestApproval,
          invoke: async (c, t, a) => {
            const full = opts.connectors.find((x) => x.id === c.id);
            if (!full) return { content: "Connector is no longer available.", isError: true };
            return ports.callConnectorTool(full, t, a, { signal });
          },
        }),
    });

  // Atlas's own write tools ask first. Connector tools are excluded (the bridge
  // owns their gate) and so is anything already behind a composer switch: a
  // prompt on top of a toggle the person just set is one they learn to skip.
  const gated = withGate(run, {
    decide: (name) => (gatedInChat(name) ? decideToolApproval(opts.toolPolicy(), name) : "allow"),
    requestApproval: (name, args) => {
      const info = describePending(name, args);
      return requestApproval({
        surface: "atlas",
        toolName: name,
        connectorId: "atlas",
        connectorName: "Atlas",
        tool: name,
        description: info.title,
        args: formatArgsForReview(args),
      });
    },
    signal,
  });

  const runTool: ChatToolRunner["runTool"] = async (name, args, callId) => {
    const no = plan?.refuse(name, args);
    if (no) return { content: no, isError: true, display: "waiting for the plan" };
    return gated(name, args, callId) as Promise<ToolResult>;
  };

  return { runTool, subagentTurn };
}

/** The tool definitions a turn offers, exported for the loop's `toolDefs`. */
export type { ToolDef, LoopMessage };
