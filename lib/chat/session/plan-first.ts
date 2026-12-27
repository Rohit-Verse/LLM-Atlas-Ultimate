/**
 * "Plan first" in Chat, by the same rule as in Code and in one turn.
 *
 * Until the plan is approved Atlas may read, search and ask, and nothing that
 * changes anything runs. The plan reaches the person through a tool call, or,
 * from a model that writes it as its answer instead, as that text. After their
 * yes the same turn carries it out.
 *
 * In Chat a file is written in the reply, where no tool can be refused. So a
 * reply that begins one before the yes is ended there and taken back, and until
 * the yes the model has instructions of its own that say nothing of making.
 */
import type { FinishWord } from "@/lib/agent-core/loop";
import { looksLikePlan } from "@/lib/agent-core/replies";
import type { AgentToolResult } from "@/lib/agent-core/types";
import { filesIn } from "@/lib/chat/artifact-extract";
import { approval } from "@/lib/plan/steps";
import { classify } from "@/lib/tools/spec";
import type { PlanDecision } from "./asks";

export const PLAN_TOOL = "exit_plan_mode";

export const PLAN_FIRST_NOTE = `The person wants to see a plan before anything is made. Nothing is made yet: write no file and no code. Look into it first where that helps: read, search, and ask if there is something only they know that would change the plan. Then call ${PLAN_TOOL} with the plan in markdown:
- one line with the goal;
- numbered steps, short and concrete, in the order you will do them, with the name of each file you will make;
- what they will have at the end, and how you will check it.
Leave out what goes without saying. After their yes you carry it out in this same turn.
If the message needs no plan (a question, a quick fact), answer it and do not call the tool.`;

/** Said with a request that offers no tool, after a reply that began to make things before the yes. */
export const WRITE_PLAN =
  "The person has not seen a plan yet, so nothing may be made, and what you began is not kept. Write the plan now, in words, as your whole reply: " +
  "one line with the goal, then the numbered steps in the order you will do them, with the name of each file you will make, then what they will have at the end and how you will check it. " +
  "No code and no files: they come after the yes. This step has no tools.";

const CARRY_OUT = "Carry it out now, step by step, and check the result. They can see the plan, so do not repeat it.";
const revise = (feedback: string) => `The user wants the plan changed: ${feedback}\nRevise it and call ${PLAN_TOOL} with the new plan.`;

/** Commands that only look, in tools that can also change something. */
const LOOKING = new Set(["list", "read", "view"]);
/** The tools that have them. */
const CAN_LOOK = new Set(["workspace", "memory"]);
/** Only looks, and is of no use before there is a plan. */
const COMES_LATER = "todo_write";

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

/** Whether a tool is any use before the yes. */
export const helpsPlanning = (name: string): boolean => name !== COMES_LATER && (CAN_LOOK.has(name) || onlyLooks(name, ""));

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
  /** The turn is about to end with this text. Something to send back, that the plan is still to be written, or null to let it end. */
  beforeFinish(content: string): Promise<FinishWord>;
}

export function createPlanGate(o: {
  ask: (plan: string) => Promise<PlanDecision>;
  /** A connector's own word that a tool only reads. It still asks before it runs. */
  connectorReads?: (name: string) => boolean;
  /** Says whether the steps of it are on the checklist now. */
  onApproved?: (plan: string) => Promise<boolean> | boolean;
}): PlanGate {
  let planning = true;
  const put = async (plan: string) => {
    const said = await o.ask(plan);
    const { approved, feedback } = said;
    if (!approved) return { approved, feedback, yes: "" };
    planning = false;
    const listed = await o.onApproved?.(approval(plan, said, false).plan);
    return { approved, feedback, yes: approval(plan, said, !!listed).words + CARRY_OUT };
  };
  return {
    get planning() {
      return planning;
    },
    offers: (name) => (planning ? helpsPlanning(name) || !!o.connectorReads?.(name) : name !== PLAN_TOOL),
    refuse: (name, args) =>
      !planning || (name !== COMES_LATER && onlyLooks(name, args)) || o.connectorReads?.(name)
        ? null
        : `Not yet: the plan has not been approved, so nothing may change. Read and search as you need, then call ${PLAN_TOOL} with the plan.`,
    async propose(plan) {
      if (!planning) return { content: "The plan is approved already. Carry on with the work." };
      const { approved, feedback, yes } = await put(plan);
      if (approved) return { content: yes, display: "approved" };
      return {
        content: feedback ? revise(feedback) : "The user has not approved the plan. Ask in one sentence what they would like to change, and stop there.",
        display: "sent back",
      };
    },
    async beforeFinish(content) {
      if (!planning) return null;
      if (filesIn(content).length) return { write: true };
      if (!looksLikePlan(content)) return null;
      const { approved, feedback, yes } = await put(content);
      return approved ? `[Atlas] ${yes}` : feedback ? `[Atlas] ${revise(feedback)}` : null;
    },
  };
}
