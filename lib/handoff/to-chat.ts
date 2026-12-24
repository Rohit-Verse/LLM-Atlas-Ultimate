"use client";

/** A coding task is talked about in Chat: what was asked, what came of it, and what it changed. */

import { textFile, type Carry } from "@/lib/chat/carry";
import { unifiedDiff, type NetChange } from "@/lib/code/engine/review";
import type { TraceEvent } from "@/lib/engine/types";

const MOST_SAID = 1_500;
const clip = (t: string) => (t.length > MOST_SAID ? `${t.slice(0, MOST_SAID).trimEnd()} (…)` : t);

export function taskAsText(name: string, trace: readonly TraceEvent[], changes: readonly NetChange[]): string {
  const said = trace.flatMap((e) => (e.kind === "user" ? [`Person: ${clip(e.text)}`] : e.kind === "assistant" && e.text.trim() ? [`Atlas Code: ${clip(e.text.trim())}`] : []));
  const parts = [`# Coding task: ${name}`, "## What was said", ...said];
  if (changes.length) {
    parts.push("## What it changed", changes.map((c) => `- ${c.path} (${c.before === null ? "new" : c.after === null ? "deleted" : "changed"})`).join("\n"));
    parts.push(...changes.filter((c) => c.after !== null).map((c) => `### ${c.path}\n\`\`\`diff\n${unifiedDiff(c.path, c.before, c.after)}\n\`\`\``));
  }
  return parts.join("\n\n");
}

export const discuss = (projectId: string, name: string, trace: readonly TraceEvent[], changes: readonly NetChange[]): Carry => ({
  project: projectId,
  files: [textFile(name, taskAsText(name, trace, changes))],
});
