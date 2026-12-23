/**
 * Whether a build is over when the model says so.
 *
 * The chat counterpart of `lib/code/engine/finish.ts`: a build that says it
 * wrote a page and wrote none, or that stops with steps of its own plan still
 * open, is sent back to work once for each. Plain chat is never checked. "I've
 * rewritten the paragraph:" is an answer there, not a claim about a file.
 */
import { claimsChange } from "@/lib/agent-core/replies";
import type { WorkspaceTask } from "@/lib/chat/workspace/types";

export interface BuildFinishState {
  /** A file, an artifact or a task changed in this turn. */
  changed: boolean;
  tasks: readonly WorkspaceTask[];
}

export function createBuildFinishCheck(): (content: string, state: BuildFinishState) => string | null {
  const said = new Set<string>();
  const once = (key: string, text: string) => (said.has(key) ? null : (said.add(key), text));
  return (content, { changed, tasks }) => {
    // Code in the reply becomes an artifact, so it counts as delivered.
    if (!changed && !content.includes("```") && claimsChange(content)) {
      return once(
        "claim",
        "You say you made or changed something, but nothing was written in this turn. Write it now with the tools, or say plainly that it was not done and why.",
      );
    }
    const open = tasks.filter((t) => t.status === "pending" || t.status === "active");
    if (changed && open.length) {
      return once(
        "tasks",
        `The plan still has ${open.length === 1 ? "an open step" : `${open.length} open steps`}:\n${open
          .slice(0, 8)
          .map((t) => `- ${t.title}`)
          .join("\n")}\nCarry on with them now. Mark a step done with the tasks tool if it is, or blocked with a note if it cannot be.`,
      );
    }
    return null;
  };
}
