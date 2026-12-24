import type { TraceEvent } from "@/lib/engine/types";
import { netChanges } from "@/lib/code/engine/review";
import type { ChangeRecord } from "@/lib/code/tools";

/** How a coding task that came from a chat stands. It is kept with the message there. */
export interface Handoff {
  projectId: string;
  /** Known once the task has begun. */
  taskId?: string;
  state: "working" | "done" | "stopped" | "failed";
  /** The files it changed. */
  changed?: string[];
}

export interface Outcome {
  state: Exclude<Handoff["state"], "working">;
  text: string;
  changed: string[];
}

/** What the last turn of a task came to, from what was recorded of it. */
export function outcomeOf(trace: readonly TraceEvent[]): Outcome {
  const from = trace.findLastIndex((e) => e.kind === "user");
  const turn = trace.slice(from + 1);
  const said = turn.findLast((e) => e.kind === "assistant" && !!e.text.trim());
  const text = said?.kind === "assistant" ? said.text.trim() : "";
  const changes = trace.flatMap((e): ChangeRecord[] => (e.kind === "tool" ? (e.changes ?? (e.change ? [e.change] : [])) : []));
  const changed = netChanges(changes).map((n) => n.path);
  const note = turn.findLast((e) => e.kind === "system");
  // Nothing was reported: it did not come to its own end.
  if (!turn.some((e) => e.kind === "report")) {
    const wrong = note?.kind === "system" && note.tone === "error" ? note.text : "";
    return { state: wrong ? "failed" : "stopped", text: wrong ? [text, wrong].filter(Boolean).join("\n\n") : text, changed };
  }
  return { state: "done", text, changed };
}
