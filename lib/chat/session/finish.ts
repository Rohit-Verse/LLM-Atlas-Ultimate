/**
 * Whether a build is over when the model says so.
 *
 * The chat counterpart of `lib/code/engine/finish.ts`: a build that says it
 * wrote a page and wrote none, or that stops with steps of its own plan still
 * open, is sent back to work once for each. Plain chat is never checked. "I've
 * rewritten the paragraph:" is an answer there, not a claim about a file.
 */
import type { FinishWord } from "@/lib/agent-core/loop";
import { claimsChange, handsOver, startsWriting } from "@/lib/agent-core/replies";
import { sourceName } from "@/lib/chat/artifact-extract";
import type { WorkspaceTask } from "@/lib/chat/workspace/types";

/**
 * Said to have a build written, with a request that offers no tool. It names
 * the form, and what to begin with: a model that has been calling tools
 * otherwise announces the file and ends there.
 */
export const WRITE_FILES =
  "Write the files now, directly in your reply. Put each complete file in its own fenced code block tagged with its path, like " +
  '```html path="index.html", and begin with the first one: no announcement, no excerpts, no placeholders. This step has no tools. ' +
  "Use what you have found, and if something could not be found out, say so in one sentence after the files.";

export interface BuildFinishState {
  /** A file changed in this turn. */
  changed: boolean;
  /** Files the reply shows a part of under their name, which changed nothing. */
  parts?: readonly string[];
  tasks: readonly WorkspaceTask[];
  /** The files there are, by path. */
  files?: readonly string[];
}

/**
 * The steps that are left.
 *
 * Not the last one, when the model was on it as it wrote its answer: "Sum up
 * what was made" ends with that answer, and sending it back to tick the box
 * costs a round and a second summary. A step that is about a file ends when
 * that file is there.
 */
export function openSteps(tasks: readonly WorkspaceTask[], files: readonly string[] = []): WorkspaceTask[] {
  const open = tasks.filter((t) => t.status === "pending" || t.status === "active");
  if (open.length !== 1 || open[0].status !== "active") return open;
  const named = open[0].title.split(/[\s,;:()"'`]+/).flatMap((w) => sourceName(w.replace(/[.]+$/, "")) ?? []);
  return named.every((n) => files.some((f) => f === n || f.endsWith(`/${n}`))) ? [] : open;
}

export function createBuildFinishCheck(): (content: string, state: BuildFinishState) => FinishWord {
  const said = new Set<string>();
  const once = (key: string, text: string) => (said.has(key) ? null : (said.add(key), text));
  return (content, { changed, tasks, parts, files }) => {
    if (parts?.length) {
      return once("parts", `You showed a part of ${parts.join(" and ")}, so ${parts.length > 1 ? "these files have" : "the file has"} not changed. Make the change with str_replace in the workspace tool, or write the whole file.`);
    }
    // Code in the reply becomes a file, so it counts as delivered.
    if (!changed && !content.includes("```") && (claimsChange(content) || handsOver(content) || startsWriting(content))) {
      // Files that are there are changed with the tool. Without any, all that is missing is the writing.
      return files?.length
        ? once("claim", "You say it is done, but nothing was written in this turn. Do it now, or say plainly that it was not done and why.")
        : { write: true };
    }
    const open = openSteps(tasks, files);
    if (changed && open.length) {
      return once(
        "tasks",
        `Your checklist still has ${open.length === 1 ? "an open step" : `${open.length} open steps`}:\n${open
          .slice(0, 8)
          .map((t) => `- ${t.title}`)
          .join("\n")}\nCarry on with them now. If they are done, say so with todo_write. If one cannot be done, leave it open and say why in your answer.`,
      );
    }
    return null;
  };
}
