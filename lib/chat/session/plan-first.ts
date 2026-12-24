/**
 * "Plan first" in Chat, by the same rule as in Code and in one turn.
 *
 * Until the plan is approved Atlas may read, search and ask, and nothing that
 * changes anything runs. The plan reaches the person through a tool call, or,
 * from a model that writes it as its answer instead, as that text. After their
 * yes the same turn carries it out.
 */
import { looksLikePlan } from "@/lib/agent-core/replies";
import type { AgentToolResult } from "@/lib/agent-core/types";
import { classify } from "@/lib/tools/spec";
import type { PlanDecision } from "./asks";

export const PLAN_TOOL = "exit_plan_mode";

export const PLAN_FIRST_NOTE = `The person asked for a plan before anything is done. Look into it first: read, search, and ask if there is something only they know that would change the plan. Nothing that changes anything will run yet. Then call ${PLAN_TOOL} with the plan in markdown:
- one line with the goal;
- numbered steps, short and concrete, in the order you will do them;
- what they will have at the end, and how you will check it.
Leave out what goes without saying. When they approve it, carry it out in this same turn.
If the message needs no plan (a question, a quick fact), answer it and do not call the tool.`;

const APPROVED = "The user approved the plan. Carry it out now, step by step, and check the result. They can see the plan, so do not repeat it.";
const revise = (feedback: string) => `The user wants the plan changed: ${feedback}\nRevise it and call ${PLAN_TOOL} with the new plan.`;

/** Commands that only look, in tools that can also change something. */
const LOOKING = new Set(["list", "read", "view"]);
/** The tools that have them. */
const CAN_LOOK = new Set(["workspace", "memory"]);

function onlyLooks(name: string, args: string): boolean {
  const { sideEffect, surface } = classify(name);
  if (sideEffect === "read" || sideEffect === "network") return true;
  if (surface === "connector") return false;
  try {
    return LOOKING.has(String((JSON.parse(args || "{}") as { command?: unknown }).command));
  } catch {
    return false;
  }
}

export interface PlanGate {
  /** The plan is not approved yet. */
  readonly planning: boolean;
  /**
   * Whether a tool is any use now: before the yes one that can look, after it
   * not the one that shows a plan. A model given a tool that is refused, or
   * that has done its work, calls it all the same.
   */
  offers(name: string): boolean;
  /** Why a call may not run now, or null when it may. */
  refuse(name: string, args: string): string | null;
  /** Put a plan to the person, and tell the model what they said. */
  propose(plan: string): Promise<Pick<AgentToolResult, "content" | "display">>;
  /** The turn is about to end with this text. Something to send back, or null to let it end. */
  beforeFinish(content: string): Promise<string | null>;
}

export function createPlanGate(o: {
  ask: (plan: string) => Promise<PlanDecision>;
  /** A connector's own word that a tool only reads. It still asks before it runs. */
  connectorReads?: (name: string) => boolean;
  onApproved?: () => void;
}): PlanGate {
  let planning = true;
  const put = async (plan: string) => {
    const decision = await o.ask(plan);
    if (decision.approved) {
      planning = false;
      o.onApproved?.();
    }
    return decision;
  };
  return {
    get planning() {
      return planning;
    },
    offers: (name) => (planning ? name !== "todo_write" && (CAN_LOOK.has(name) || onlyLooks(name, "") || !!o.connectorReads?.(name)) : name !== PLAN_TOOL),
    refuse: (name, args) =>
      !planning || onlyLooks(name, args) || o.connectorReads?.(name)
        ? null
        : `Not yet: the plan has not been approved, so nothing may change. Read and search as you need, then call ${PLAN_TOOL} with the plan.`,
    async propose(plan) {
      if (!planning) return { content: "The plan is approved already. Carry on with the work." };
      const { approved, feedback } = await put(plan);
      if (approved) return { content: APPROVED, display: "approved" };
      return {
        content: feedback ? revise(feedback) : "The user has not approved the plan. Ask in one sentence what they would like to change, and stop there.",
        display: "sent back",
      };
    },
    async beforeFinish(content) {
      if (!planning || !looksLikePlan(content)) return null;
      const { approved, feedback } = await put(content);
      return approved ? `[Atlas] ${APPROVED}` : feedback ? `[Atlas] ${revise(feedback)}` : null;
    },
  };
}
