/**
 * One Atlas Code turn: the user's message in, a verified change out.
 *
 *   agent loop ─► verify ─► (failed? fix and verify again, twice at most)
 *              └► review (optional, on a second model) ─► report
 *
 * The loop is the shared agent core (`lib/agent-core/loop.ts`). What is
 * specific to Code is here: the tool set and how each call is gated, the
 * engine-run tools (sub-agents, the checklist, questions, plan approval), and
 * what happens after the model says it is done. A model saying "it should
 * work" is not the end of a turn; the project's own checks are.
 *
 * Plain TypeScript with injected ports: no React, no store, no fetch. The
 * store supplies the ports; the tests supply fakes.
 */

import type { ToolDef } from "@/lib/router";
import { runAgentLoop, type LoopMessage, type WireEvent } from "@/lib/agent-core/loop";
import { withGate } from "@/lib/agent-core/gate";
import type { AgentToolResult } from "@/lib/agent-core/types";
import { trimToolTranscript, trimPolicyFor } from "@/lib/chat/transcript-trim";
import { getModelById } from "@/lib/catalog";
import { debugProtocol } from "@/lib/engine/debug";
import { describeFailures, detectChecks, runChecks, type CheckDef } from "@/lib/engine/verify";
import type { AgentRole } from "@/lib/engine/orchestrator";
import type { Verdict } from "@/lib/engine/types";
import type { FileContent } from "../project/files";
import { CODE_READ_TOOLS, CODE_TOOL_DEFS, CODE_TOOL_NAMES, GIT_TOOL_DEF, runCodeTool, type ChangeRecord } from "../tools";
import type { ShellManager } from "../tools/shells";
import type { Workspace } from "../workspace";
import {
  decide,
  matchPostHooks,
  matchPreHook,
  PLAN_MODE_REFUSAL,
  type Hook,
  type PermissionMode,
  type ToolPolicy,
} from "./permissions";
import {
  netChanges,
  REVIEW_PROMPT,
  reviewOutcome,
  reviewRequest,
  turnDiff,
  verificationState,
  type NetChange,
  type VerificationState,
} from "./review";

export const MAX_ROUNDS = 40;
export const SUBAGENT_ROUNDS = 15;
/** Fix-and-verify cycles after a failed check, before the turn reports the failure. */
export const MAX_FIX_ATTEMPTS = 2;
const MAX_HOOK_OUTPUT = 2_000;
const MAX_PARALLEL = 3;

export interface Todo {
  content: string;
  status: "pending" | "in_progress" | "completed";
  activeForm?: string;
}

export interface TurnReport {
  files: { path: string; kind: "new" | "modified" | "deleted" }[];
  commands: string[];
  verdicts: Verdict[];
  verification: VerificationState;
  review?: { outcome: "pass" | "concerns"; text: string; modelId: string };
  fixAttempts: number;
  costUsd: number;
  tokens: number;
}

/** What the UI is told, as it happens. */
export type CodeEvent =
  | { type: "assistant_start"; id: string; agent?: string }
  | { type: "text"; id: string; delta: string }
  | { type: "reasoning"; id: string; delta: string }
  | { type: "assistant_done"; id: string; promptTokens?: number; completionTokens?: number }
  | { type: "tool_start"; id: string; name: string; args: string }
  | { type: "tool_progress"; id: string; note: string }
  | { type: "tool_done"; id: string; result: string; isError?: boolean; display?: string; changes?: ChangeRecord[] }
  /** Tokens spent outside the main transcript (sub-agents, the reviewer). */
  | { type: "usage"; promptTokens?: number; completionTokens?: number; modelId: string }
  | { type: "todos"; todos: Todo[] }
  /** How much the main model is being sent this round, in characters. */
  | { type: "context"; chars: number }
  | { type: "status"; text: string; tone?: "info" | "error" }
  | { type: "verdict"; verdict: Verdict }
  | { type: "mode"; mode: PermissionMode }
  | { type: "review"; outcome: "pass" | "concerns"; text: string; modelId: string }
  | { type: "done"; summary: string; report: TurnReport }
  | { type: "error"; message: string; code?: string };

export interface PlanDecision {
  approved: boolean;
  /** The mode to carry the plan out in. */
  mode?: Exclude<PermissionMode, "plan">;
  feedback?: string;
}

export interface CodeTurnPorts {
  /** One streaming request to the router, keys and signal already bound. */
  stream: (modelId: string, messages: LoopMessage[], tools?: ToolDef[]) => AsyncIterable<WireEvent>;
  ws: Workspace;
  shells: ShellManager;
  /** Files read and directories whose notes were shown, kept across turns. */
  seen: Set<string>;
  memoryShown: Set<string>;
  onTerminal?: (text: string) => void;
  runPython?: (code: string) => Promise<{
    output: string;
    error?: string;
    written: { path: string; before: FileContent | null; after: FileContent }[];
  }>;
  /** Tools borrowed from chat: web_search, web_fetch, skill and connectors. */
  externalTool?: (name: string, args: string) => Promise<AgentToolResult>;
  externalToolDefs?: ToolDef[];
  askUser?: (q: { question: string; options?: string[] }) => Promise<string>;
  approvePlan?: (plan: string) => Promise<PlanDecision>;
  requestApproval?: (name: string, args: string, callId: string) => Promise<boolean>;
  costOf: (modelId: string, promptTokens?: number, completionTokens?: number) => number;
  uid: () => string;
}

export interface CodeTurnOptions {
  /** The user's message, mentions already expanded. */
  message: string;
  /** Earlier turns, without the system prompt. */
  history: LoopMessage[];
  system: string;
  projectName: string;
  modelId: string;
  /** Read live: approving a plan changes it mid-turn. */
  getMode: () => PermissionMode;
  setMode: (m: PermissionMode) => void;
  policy: ToolPolicy;
  hooks: Hook[];
  roles: Record<string, AgentRole>;
  /** Run the project's checks after the agent changes files. */
  verify: boolean;
  /** Have a sub-agent review the diff; `reviewerModelId` may differ from the main model. */
  review: boolean;
  reviewerModelId?: string;
  /** Stop starting new rounds once the turn has spent this much. 0 = no ceiling. */
  costCeilingUsd?: number;
  maxRounds?: number;
  drainSteering?: () => LoopMessage[];
  signal: AbortSignal;
  onEvent: (ev: CodeEvent) => void;
}

export interface CodeTurnResult {
  /** Everything this turn added to the conversation, ready to append to history. */
  messages: LoopMessage[];
  report: TurnReport;
  summary: string;
  ok: boolean;
}

// ── Engine-run tool definitions ─────────────────────────────────────────────

const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

const TODO_DEF = fn(
  "todo_write",
  "Keep a checklist for work with several steps; the user sees it as you work. Send the whole list each time (it replaces the last one). Keep exactly one item in_progress, and mark items completed as soon as they are done. Skip it for one-step tasks.",
  {
    todos: {
      type: "array",
      items: {
        type: "object",
        properties: {
          content: { type: "string" },
          status: { type: "string", enum: ["pending", "in_progress", "completed"] },
          activeForm: { type: "string", description: "Present tense, e.g. 'Running the tests'." },
        },
        required: ["content", "status"],
      },
    },
  },
  ["todos"],
);

const ASK_DEF = fn(
  "ask_user",
  "Ask the user a question and wait for the answer. Only when you cannot proceed sensibly without their choice. Offer 2-4 short options when the answer is one of a few.",
  { question: { type: "string" }, options: { type: "array", items: { type: "string" } } },
  ["question"],
);

const EXIT_PLAN_DEF = fn(
  "exit_plan_mode",
  "In plan mode, present your plan to the user for approval. If they approve, you may carry it out straight away. Only call this in plan mode, once the plan is complete.",
  { plan: { type: "string", description: "The plan, in markdown." } },
  ["plan"],
);

function taskDef(roles: Record<string, AgentRole>): ToolDef {
  const list = Object.values(roles)
    .map((r) => `${r.id}${r.readonly ? "" : " (edits files)"}`)
    .join(", ");
  return fn(
    "task",
    `Start a sub-agent with a fresh context on a self-contained task; it returns a report. Use it for broad exploration or a parallel investigation so your own context stays small. Several read-only tasks in one reply run at the same time. Roles: ${list}.`,
    {
      description: { type: "string", description: "Three to five words." },
      prompt: { type: "string", description: "Everything the sub-agent needs: it sees nothing else." },
      subagent_type: { type: "string", description: "A role id. Default: explorer." },
    },
    ["prompt"],
  );
}

const ENGINE_TOOLS = new Set(["todo_write", "ask_user", "exit_plan_mode", "task"]);
const PARALLEL_EXTERNAL = new Set(["web_search", "web_fetch"]);
const BOOKKEEPING = new Set(["todo_write", "ask_user", "exit_plan_mode"]);

function parse(args: string): Record<string, unknown> {
  try {
    const v = args.trim() ? JSON.parse(args) : {};
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function parseTodos(args: string): Todo[] | null {
  const raw = parse(args).todos;
  if (!Array.isArray(raw)) return null;
  const todos: Todo[] = [];
  for (const t of raw.slice(0, 30)) {
    const content = typeof t?.content === "string" ? t.content.trim().slice(0, 200) : "";
    const status = t?.status;
    if (!content || !["pending", "in_progress", "completed"].includes(status)) continue;
    todos.push({ content, status, activeForm: typeof t.activeForm === "string" ? t.activeForm.slice(0, 200) : undefined });
  }
  return todos;
}

function roleOf(roles: Record<string, AgentRole>, args: string): AgentRole | null {
  const id = String(parse(args).subagent_type ?? "").trim() || "explorer";
  return roles[id] ?? null;
}

// ── The turn ────────────────────────────────────────────────────────────────

export async function runCodeTurn(ports: CodeTurnPorts, o: CodeTurnOptions): Promise<CodeTurnResult> {
  const { onEvent, signal } = o;
  const changes: ChangeRecord[] = [];
  const commands: string[] = [];
  const verdicts: Verdict[] = [];
  let spent = 0;
  let tokens = 0;
  let fixAttempts = 0;

  const charge = (modelId: string, p?: number, c?: number) => {
    spent += ports.costOf(modelId, p, c);
    tokens += (p ?? 0) + (c ?? 0);
  };
  const overBudget = () =>
    o.costCeilingUsd && o.costCeilingUsd > 0 && spent >= o.costCeilingUsd
      ? {
          reason: "budget",
          message: `The turn reached its cost ceiling ($${o.costCeilingUsd.toFixed(2)}), so it stopped starting new steps.`,
        }
      : null;

  const toolCtx = {
    ws: ports.ws,
    shells: ports.shells,
    onTerminal: ports.onTerminal,
    seen: ports.seen,
    memoryShown: ports.memoryShown,
    runPython: ports.runPython,
    uid: ports.uid,
  };

  const toolDefs: ToolDef[] = [
    ...CODE_TOOL_DEFS.filter((d) => d.function.name !== "run_python" || ports.runPython),
    ...("git" in ports.ws && typeof (ports.ws as { git?: unknown }).git === "function" ? [GIT_TOOL_DEF] : []),
    TODO_DEF,
    ...(ports.askUser ? [ASK_DEF] : []),
    ...(ports.approvePlan ? [EXIT_PLAN_DEF] : []),
    taskDef(o.roles),
    ...(ports.externalToolDefs ?? []),
  ];

  /**
   * Run one call, ungated. `depth` 1 is a sub-agent: no nesting, no
   * questions, no plan approval, and no checklist of its own.
   */
  const runUngated = async (name: string, args: string, callId: string, depth: number): Promise<AgentToolResult> => {
    if (CODE_TOOL_NAMES.includes(name)) {
      if (name === "bash") {
        const cmd = String(parse(args).command ?? "").trim();
        if (cmd) commands.push(cmd);
      }
      const r = await runCodeTool(name, args, toolCtx);
      if (r.changes) changes.push(...r.changes);
      return { content: r.result, isError: r.isError, display: r.display, meta: r.changes };
    }
    if (ENGINE_TOOLS.has(name) && depth > 0) {
      return { content: `${name} is not available to a sub-agent. Finish your report instead.`, isError: true };
    }
    switch (name) {
      case "todo_write": {
        const todos = parseTodos(args);
        if (!todos) return { content: "todos must be an array of {content, status}.", isError: true };
        onEvent({ type: "todos", todos });
        const done = todos.filter((t) => t.status === "completed").length;
        const active = todos.filter((t) => t.status === "in_progress");
        return {
          content:
            `Checklist saved: ${done} of ${todos.length} done.` +
            (active.length > 1 ? " Keep only one item in progress at a time." : ""),
          display: `${done}/${todos.length} done`,
        };
      }
      case "ask_user": {
        const a = parse(args);
        const question = String(a.question ?? "").trim();
        if (!question) return { content: "question is required.", isError: true };
        const options = Array.isArray(a.options) ? a.options.map(String).slice(0, 4) : undefined;
        const answer = (await ports.askUser!({ question, options })).trim();
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        return { content: answer ? `The user answered: ${answer}` : "The user did not answer. Make the most reasonable choice and say so." };
      }
      case "exit_plan_mode": {
        if (o.getMode() !== "plan") {
          return { content: "You are not in plan mode. Go ahead with the work." };
        }
        const plan = String(parse(args).plan ?? "").trim();
        if (!plan) return { content: "plan is required: write it in markdown.", isError: true };
        const decision = await ports.approvePlan!(plan);
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        if (decision.approved) {
          const mode = decision.mode ?? "acceptEdits";
          o.setMode(mode);
          onEvent({ type: "mode", mode });
          return {
            content: `The user approved the plan. Plan mode is over (now: ${mode}). Carry the plan out now, step by step, keeping a todo_write checklist, and verify as you go.`,
            display: "approved",
          };
        }
        return {
          content: `The user did not approve the plan.${decision.feedback ? ` Their feedback: ${decision.feedback}` : ""} Stay in plan mode: revise the plan and call exit_plan_mode again, or ask what they want.`,
          display: "not approved",
        };
      }
      case "task":
        return runSubagent(args, callId);
      default:
        if (ports.externalTool) return ports.externalTool(name, args);
        return { content: `Unknown tool: ${name}`, isError: true };
    }
  };

  const gate = (depth: number) => {
    const gated = (name: string, args: string, callId: string) => runUngated(name, args, callId, depth);
    const taskReadOnly = (args: string) => roleOf(o.roles, args)?.readonly !== false;
    const withHooks = withGate(gated, {
      decide: (name, args) => {
        const v = decide(o.getMode(), name, o.policy, { taskReadOnly: taskReadOnly(args), args });
        return v === "plan" ? "deny" : v;
      },
      preHook: (name, args) => {
        const h = matchPreHook(o.hooks, name, args);
        return h ? { reason: `pattern /${h.pattern}/ on ${h.toolMatch}` } : null;
      },
      requestApproval: ports.requestApproval,
      postHook:
        depth === 0
          ? async (name) => {
              let extra = "";
              for (const h of matchPostHooks(o.hooks, name)) {
                if (signal.aborted) throw new DOMException("Aborted", "AbortError");
                ports.onTerminal?.(`$ ${h.run}  [hook]\n`);
                const res = await ports.ws.exec(h.run!, ports.onTerminal);
                const status = res.timedOut ? "timed out" : `exit ${res.code}`;
                extra += `\n\n[hook "${h.run}" → ${status}]\n${res.output.slice(-MAX_HOOK_OUTPUT).trim()}`;
              }
              return extra || undefined;
            }
          : undefined,
      signal,
    });
    return async (name: string, args: string, callId: string): Promise<AgentToolResult> => {
      const v = decide(o.getMode(), name, o.policy, { taskReadOnly: taskReadOnly(args), args });
      if (v === "plan") return { content: PLAN_MODE_REFUSAL, isError: true, display: "plan mode" };
      return withHooks(name, args, callId);
    };
  };

  const concurrencySafe = (name: string, args: string) =>
    CODE_READ_TOOLS.has(name) ||
    PARALLEL_EXTERNAL.has(name) ||
    (name === "task" && roleOf(o.roles, args)?.readonly === true);

  /** A sub-agent: a fresh loop with a role's prompt and a narrower tool set. */
  async function runSubagent(args: string, callId: string): Promise<AgentToolResult> {
    const a = parse(args);
    const prompt = String(a.prompt ?? "").trim();
    if (!prompt) return { content: "task needs a prompt.", isError: true };
    const role = roleOf(o.roles, args);
    if (!role) {
      return { content: `Unknown sub-agent role. Available: ${Object.keys(o.roles).join(", ")}.`, isError: true };
    }
    const modelId = role.modelId && getModelById(role.modelId) ? role.modelId : o.modelId;
    const readTools = new Set([...CODE_READ_TOOLS, "web_search", "web_fetch"]);
    const defs = toolDefs.filter((d) => {
      const n = d.function.name;
      if (ENGINE_TOOLS.has(n)) return false;
      return role.readonly ? readTools.has(n) : !n.startsWith("mcp__");
    });
    const label = role.name.toLowerCase();
    let used = 0;
    const run = gate(1);
    const result = await runAgentLoop(
      [
        {
          role: "system",
          content: `${role.prompt}\n\nYou are working inside the project "${o.projectName}". Use your tools, then reply with a dense report: facts, file paths and the relevant lines. You cannot ask the user anything.`,
        },
        { role: "user", content: prompt },
      ],
      {
        stream: (messages, tools) => ports.stream(modelId, messages, tools),
        runTool: async (name, toolArgs, id) => {
          used++;
          onEvent({ type: "tool_progress", id: callId, note: `${label} · ${used} tool${used === 1 ? "" : "s"} · ${name}` });
          const r = await run(name, toolArgs, id);
          if (r.meta && Array.isArray(r.meta) && r.meta.length) {
            onEvent({ type: "tool_progress", id: callId, note: `${label} edited ${(r.meta as ChangeRecord[]).map((c) => c.path).join(", ")}` });
          }
          return r;
        },
        toolDefs: defs,
        maxRounds: Math.min(role.maxIterations * 2, SUBAGENT_ROUNDS),
        maxContinuations: 1,
        isConcurrencySafe: concurrencySafe,
        maxParallel: MAX_PARALLEL,
        shouldStop: overBudget,
        trimTranscript: (convo, boundary) => trimToolTranscript(convo, boundary, trimPolicyFor(getModelById(modelId))),
        signal,
      },
      (ev) => {
        if (ev.type === "usage") {
          charge(modelId, ev.promptTokens, ev.completionTokens);
          onEvent({ type: "usage", promptTokens: ev.promptTokens, completionTokens: ev.completionTokens, modelId });
        }
      },
    );
    const report = result.content.trim() || "The sub-agent finished without a report.";
    return {
      content: report,
      display: `${label} · ${used} tool${used === 1 ? "" : "s"}`,
      isError: result.errored && !result.content.trim(),
    };
  }

  // ── Main loop, then verify, fix, verify ─────────────────────────────────

  const messages: LoopMessage[] = [{ role: "user", content: o.message }];
  let summary = "";
  let ok = true;
  let checks: CheckDef[] | null = null;
  let verifyRan = false;
  const runTool = gate(0);

  for (let attempt = 0; ; attempt++) {
    const outcome = await runMain();
    if (!outcome) {
      ok = false;
      break;
    }
    // Nothing changed, or nothing should be checked: the turn is the answer.
    const changedSoFar = netChanges(changes);
    if (!o.verify || o.getMode() === "plan" || changedSoFar.length === 0 || signal.aborted) break;

    checks ??= await detectProjectChecks(ports.ws);
    verifyRan = true;
    if (!checks.length) break;
    onEvent({ type: "status", text: `Running the project's checks: ${checks.map((c) => c.command).join(", ")}` });
    const round = await runChecks(checks, async (cmd, timeoutMs) => {
      ports.onTerminal?.(`$ ${cmd}  [verify]\n`);
      return ports.ws.exec(cmd, ports.onTerminal, timeoutMs);
    }, { onVerdict: (v) => onEvent({ type: "verdict", verdict: v }) });
    verdicts.splice(0, verdicts.length, ...round);
    if (round.every((v) => v.pass)) break;
    if (attempt >= MAX_FIX_ATTEMPTS || overBudget()) break;

    fixAttempts++;
    const failed = describeFailures(round);
    const { prompt } = debugProtocol(failed, attempt, false);
    onEvent({
      type: "status",
      text: `A check failed, so the agent is fixing it (attempt ${fixAttempts} of ${MAX_FIX_ATTEMPTS}).`,
      tone: "error",
    });
    messages.push({
      role: "user",
      content: `[Atlas ran the project's checks after your change, and they failed.]\n\n${failed}\n\n${prompt}`,
    });
  }

  async function runMain(): Promise<boolean> {
    let asstId = "";
    let usage: { promptTokens?: number; completionTokens?: number } = {};
    let failed = false;
    const started = new Set<string>();
    try {
      const result = await runAgentLoop(
        [{ role: "system", content: o.system }, ...o.history, ...messages],
        {
          stream: (msgs, tools) => ports.stream(o.modelId, msgs, tools),
          runTool,
          toolDefs,
          maxRounds: o.maxRounds ?? MAX_ROUNDS,
          isConcurrencySafe: concurrencySafe,
          isFreeCall: (name) => BOOKKEEPING.has(name),
          maxParallel: MAX_PARALLEL,
          drainSteering: o.drainSteering,
          shouldStop: overBudget,
          trimTranscript: (convo, boundary) =>
            trimToolTranscript(convo, boundary, trimPolicyFor(getModelById(o.modelId))),
          signal,
        },
        (ev) => {
          switch (ev.type) {
            case "round_start":
              if (ev.resume > 0) break;
              asstId = ports.uid();
              usage = {};
              onEvent({ type: "assistant_start", id: asstId });
              break;
            case "text":
              onEvent({ type: "text", id: asstId, delta: ev.delta });
              break;
            case "context":
              onEvent({ type: "context", chars: ev.chars });
              break;
            case "thinking":
              onEvent({ type: "reasoning", id: asstId, delta: ev.delta });
              break;
            case "usage":
              usage = { promptTokens: ev.promptTokens, completionTokens: ev.completionTokens };
              charge(o.modelId, ev.promptTokens, ev.completionTokens);
              break;
            case "model_done":
              if (!failed) onEvent({ type: "assistant_done", id: asstId, ...usage });
              break;
            case "tool_start":
              started.add(ev.id);
              onEvent({ type: "tool_start", id: ev.id, name: ev.name, args: ev.arguments });
              break;
            case "tool_result":
              if (!started.has(ev.id)) onEvent({ type: "tool_start", id: ev.id, name: ev.name, args: "" });
              onEvent({
                type: "tool_done",
                id: ev.id,
                result: ev.result.content,
                isError: ev.result.isError,
                display: ev.result.display,
                changes: Array.isArray(ev.result.meta) ? (ev.result.meta as ChangeRecord[]) : undefined,
              });
              break;
            case "error":
              failed = true;
              onEvent({ type: "error", message: ev.message, code: ev.code });
              break;
          }
        },
      );
      messages.push(...result.transcript);
      if (result.content) messages.push({ role: "assistant", content: result.content });
      if (failed) return false;
      summary = result.content || summary;
      if (result.hitRoundCap) {
        onEvent({
          type: "error",
          message: `Stopped after ${o.maxRounds ?? MAX_ROUNDS} tool rounds; the task may be incomplete. Say "continue" to carry on.`,
          code: "round_cap",
        });
        return false;
      }
      if (result.stoppedBy) onEvent({ type: "status", text: result.stoppedBy, tone: "error" });
      if (result.stalled || result.truncated) {
        onEvent({
          type: "error",
          message: result.stalled
            ? "The model stopped responding mid-answer. Say \"continue\" to carry on."
            : "The answer was cut off at the output limit. Say \"continue\" to carry on.",
          code: result.stalled ? "stalled" : "truncated",
        });
        return false;
      }
      return !result.stoppedBy;
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        onEvent({ type: "error", message: "Stopped.", code: "aborted" });
      } else {
        onEvent({ type: "error", message: (e as Error).message });
      }
      return false;
    }
  }

  // ── Review ──────────────────────────────────────────────────────────────

  const net = netChanges(changes);
  let review: TurnReport["review"];
  if (o.review && net.length && !signal.aborted && !overBudget()) {
    const modelId = o.reviewerModelId || o.modelId;
    onEvent({ type: "status", text: `Reviewing the diff${modelId !== o.modelId ? ` with ${getModelById(modelId)?.name ?? modelId}` : ""}…` });
    try {
      const text = await runReview(ports, o, modelId, net, overBudget, charge);
      if (text) {
        review = { outcome: reviewOutcome(text), text, modelId };
        onEvent({ type: "review", ...review });
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        onEvent({ type: "status", text: `The review did not finish: ${(e as Error).message}`, tone: "error" });
      }
    }
  }

  const report: TurnReport = {
    files: net.map((c) => ({
      path: c.path,
      kind: c.before === null ? "new" : c.after === null ? "deleted" : "modified",
    })),
    commands: [...new Set(commands)],
    verdicts,
    verification: verificationState(verdicts, verifyRan),
    review,
    fixAttempts,
    costUsd: spent,
    tokens,
  };
  if (ok) onEvent({ type: "done", summary, report });
  return { messages, report, summary, ok };
}

async function detectProjectChecks(ws: Workspace): Promise<CheckDef[]> {
  const paths = (await ws.listFiles()).map((f) => f.path);
  const pkg = paths.includes("package.json") ? await ws.readFile("package.json").catch(() => null) : null;
  return detectChecks(pkg, paths);
}

async function runReview(
  ports: CodeTurnPorts,
  o: CodeTurnOptions,
  modelId: string,
  net: NetChange[],
  shouldStop: () => { reason: string; message: string } | null,
  charge: (modelId: string, p?: number, c?: number) => void,
): Promise<string> {
  const toolCtx = {
    ws: ports.ws,
    shells: ports.shells,
    seen: new Set<string>(),
    memoryShown: new Set<string>(ports.memoryShown),
    uid: ports.uid,
  };
  const readDefs = CODE_TOOL_DEFS.filter((d) => ["read_file", "glob", "grep"].includes(d.function.name));
  const result = await runAgentLoop(
    [
      { role: "system", content: REVIEW_PROMPT },
      { role: "user", content: reviewRequest(o.message, turnDiff(net)) },
    ],
    {
      stream: (messages, tools) => ports.stream(modelId, messages, tools),
      runTool: async (name, args) => {
        if (!readDefs.some((d) => d.function.name === name)) {
          return { content: "The reviewer can only read.", isError: true };
        }
        const r = await runCodeTool(name, args, toolCtx);
        return { content: r.result, isError: r.isError, display: r.display };
      },
      toolDefs: readDefs,
      maxRounds: 6,
      maxContinuations: 1,
      isConcurrencySafe: () => true,
      maxParallel: MAX_PARALLEL,
      shouldStop,
      signal: o.signal,
    },
    (ev) => {
      if (ev.type === "usage") {
        charge(modelId, ev.promptTokens, ev.completionTokens);
        o.onEvent({ type: "usage", promptTokens: ev.promptTokens, completionTokens: ev.completionTokens, modelId });
      }
    },
  );
  return result.content.trim();
}

