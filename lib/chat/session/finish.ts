/**
 * Whether a build is over when the model says so.
 *
 * The chat counterpart of `lib/code/engine/finish.ts`: a build that says it
 * wrote a page and wrote none, or that stops with steps of its own plan still
 * open, is sent back to work once for each. Plain chat is never checked. "I've
 * rewritten the paragraph:" is an answer there, not a claim about a file.
 */
import type { FinishWord } from "@/lib/agent-core/loop";
import { claimsChange, handsOver, saysDone, startsWriting } from "@/lib/agent-core/replies";
import { filesNamed, isFile, isOpen } from "@/lib/chat/workspace/tasks";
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
  /** Those that were written or changed in this turn. */
  written?: readonly string[];
}

/**
 * The steps that are left, as far as anybody can tell.
 *
 * One that names files ends when these were written, whether or not the model
 * ticked it: sent back to do what is done, it does it all again. Of one that
 * names none only the model knows, so its word that the work is over is taken.
 * And the last one it was on ends with the answer it was written in: "Sum up
 * what was made" is that answer.
 */
export function openSteps(tasks: readonly WorkspaceTask[], { files = [], written = [], done = false }: { files?: readonly string[]; written?: readonly string[]; done?: boolean } = {}): WorkspaceTask[] {
  const open = tasks.filter(isOpen);
  const onLast = open.length === 1 && open[0].status === "active";
  return open.filter((t) => {
    const named = filesNamed(t.title);
    return named.length ? !named.every((n) => (onLast ? files : written).some((f) => isFile(n, f))) : !done && !onLast;
  });
}

export function createBuildFinishCheck(): (content: string, state: BuildFinishState) => FinishWord {
  const said = new Set<string>();
  const once = (key: string, text: string) => (said.has(key) ? null : (said.add(key), text));
  return (content, { changed, tasks, parts, files, written }) => {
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
    const open = openSteps(tasks, { files, written, done: saysDone(content) });
    if (changed && open.length) {
      return once(
        "tasks",
        `Your checklist still has ${open.length === 1 ? "an open step" : `${open.length} open steps`}:\n${open
          .slice(0, 8)
          .map((t) => `- ${t.title}`)
          .join("\n")}\nDo what is missing now, and leave what is there as it is: nothing has to be written a second time. If a step is done already, or cannot be done, say so in one sentence.`,
      );
    }
    return null;
  };
}
