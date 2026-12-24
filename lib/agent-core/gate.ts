import type { AgentToolResult } from "./types";

/**
 * The gate every tool call passes through before it runs.
 *
 * Chat and Code each had one, written separately and ordered differently. The
 * order is the part that matters, so it is fixed here once:
 *
 *   deny → pre-hook → ask → run → post-hook
 *
 * A denial is checked first because nothing should be able to override it; a
 * hook runs before the user is asked so nobody is prompted to approve a call
 * that was going to be blocked anyway; and a post-hook only ever sees a call
 * that actually ran and succeeded.
 *
 * Every refusal is returned to the model as an error result with instructions,
 * never thrown: a model that is told why a call did not run can route around
 * it, and one that just sees the turn die cannot.
 */

export type GateDecision = "allow" | "ask" | "deny";

/** Yes, no, or no with what to do instead. */
export type ApprovalAnswer = boolean | { instead: string };

export type RunTool = (name: string, args: string, callId: string) => Promise<AgentToolResult>;

export interface GateOptions {
  /** The standing rule for this call. */
  decide: (name: string, args: string) => GateDecision;
  /** A pattern block. Return the reason to refuse the call, or null to let it through. */
  preHook?: (name: string, args: string) => { reason: string } | null;
  /**
   * Ask the user. Absent means there is nobody to ask, so "ask" is refused —
   * silently allowing it would turn the strictest setting into the loosest.
   */
  requestApproval?: (name: string, args: string, callId: string) => Promise<ApprovalAnswer>;
  /** Runs after a successful call. Its text is appended to what the model sees. */
  postHook?: (name: string, args: string, result: AgentToolResult) => Promise<string | undefined>;
  signal?: AbortSignal;
}

export const refusal = {
  denied: (name: string): AgentToolResult => ({
    content: `Tool "${name}" is disabled by the user's tool policy. Use another approach.`,
    isError: true,
    display: "denied by policy",
  }),
  blocked: (reason: string): AgentToolResult => ({
    content: `Blocked by a user hook (${reason}). Do not retry this exact call; choose a safer approach or ask the user.`,
    isError: true,
    display: "blocked by hook",
  }),
  declined: (name: string, instead?: string): AgentToolResult => ({
    content: instead
      ? `The user did not allow this ${name} call and said what to do instead: ${instead}`
      : `The user declined this ${name} call. Do not retry it verbatim — adjust your approach or finish with what you have.`,
    isError: true,
    display: "declined by user",
  }),
};

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

/** Wrap a tool runner so every call goes through the gate. */
export function withGate(run: RunTool, gate: GateOptions): RunTool {
  return async (name, args, callId) => {
    const decision = gate.decide(name, args);
    if (decision === "deny") return refusal.denied(name);

    const blocked = gate.preHook?.(name, args);
    if (blocked) return refusal.blocked(blocked.reason);

    if (decision === "ask") {
      const answer = (await gate.requestApproval?.(name, args, callId)) ?? false;
      // The user may have pressed Stop while the prompt was open.
      throwIfAborted(gate.signal);
      if (answer !== true) return refusal.declined(name, answer ? answer.instead : undefined);
    }

    const result = await run(name, args, callId);

    if (!result.isError && gate.postHook) {
      throwIfAborted(gate.signal);
      const extra = await gate.postHook(name, args, result);
      if (extra) return { ...result, content: result.content + extra };
    }
    return result;
  };
}
