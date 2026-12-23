/**
 * Whether a turn is really over when the model says so.
 *
 * Lighter models end a turn too early in a few recognisable ways: they say a
 * file was changed when none was, paste the code into the reply instead of the
 * project, write the plan as prose nobody can approve, or stop with half the
 * checklist open. Each is checked against what actually happened, and sent back
 * once in words that say what to do. Once, because a model that means it will
 * say so again, and then it is the user's turn to judge.
 *
 * Pure.
 */

import { claimsChange } from "@/lib/agent-core/replies";
import type { PermissionMode } from "./permissions";

export interface FinishState {
  mode: PermissionMode;
  /** The project is different from how the turn found it. */
  changed: boolean;
  todos: readonly { content: string; status: "pending" | "in_progress" | "completed" }[];
  /** Plan mode can ask the user for approval. */
  canPropose: boolean;
}

/** Text that is a plan: steps, and enough of it to act on. */
export function looksLikePlan(text: string): boolean {
  const steps = text.match(/^\s*(?:\d+[.)]|[-*]\s+\*\*|#{2,4}\s)/gm)?.length ?? 0;
  return text.trim().length >= 240 && steps >= 3;
}

/** Lines of code in fenced blocks, leaving out shell commands and output. */
export function pastedLines(text: string): number {
  let n = 0;
  for (const m of text.matchAll(/^```([\w+-]*)[^\n]*\n([\s\S]*?)^```/gm)) {
    if (/^(bash|sh|shell|console|zsh|powershell|text|txt|log|output|diff|mermaid)$/i.test(m[1])) continue;
    n += m[2].split("\n").filter((l) => l.trim()).length;
  }
  return n;
}

const PASTED = 15;

/** One of these per turn. Null lets the turn end. */
export function createFinishCheck(): (content: string, state: FinishState) => string | null {
  const said = new Set<string>();
  const once = (key: string, text: string): string | null => {
    if (said.has(key)) return null;
    said.add(key);
    return text;
  };

  return (content, s) => {
    if (s.mode === "plan") {
      return s.canPropose && looksLikePlan(content)
        ? once("plan", "Nobody can approve a plan written as a message. Call exit_plan_mode now with that plan, in markdown, as its `plan` argument.")
        : null;
    }
    if (!s.changed && pastedLines(content) >= PASTED) {
      return once(
        "pasted",
        "You put code in your reply, and nothing in the project has changed. If the user wants it in their project, write it there now with write_file or edit_file. If they only asked to see it, give the same answer again.",
      );
    }
    if (!s.changed && claimsChange(content)) {
      return once(
        "claim",
        "You say you changed something, but no file in the project has changed in this turn. Make the change now with the file tools, or say plainly that you did not make it and why.",
      );
    }
    const open = s.todos.filter((t) => t.status !== "completed");
    if (open.length && s.todos.length > 1) {
      return once(
        "todos",
        `Your checklist still has ${open.length === 1 ? "an open item" : `${open.length} open items`}:\n${open
          .slice(0, 8)
          .map((t) => `- ${t.content}`)
          .join("\n")}\nFinish what is left. If something is already done, mark it completed with todo_write; if it cannot be done, say so and why.`,
      );
    }
    return null;
  };
}
