/**
 * The steps of a plan: what the checklist begins with after the yes, and what
 * the plan shows as done while the work goes on. Pure.
 */
import type { TodoItem } from "@/lib/chat/types";

export type PlanPart = { kind: "text"; text: string } | { kind: "step"; number: number; text: string };

const STEP = /^ {0,3}(\d{1,2})[.)]\s+(.*)$/;
const MOST = 20;

/** The plan in order, its numbered steps apart from the rest. What is indented under a step belongs to it. */
export function partsOf(plan: string): PlanPart[] {
  const out: PlanPart[] = [];
  let fence = false;
  let blank = false;
  for (const line of plan.replace(/\r\n/g, "\n").split("\n")) {
    const last = out.at(-1);
    const step = fence ? null : STEP.exec(line);
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (step) out.push({ kind: "step", number: Number(step[1]), text: step[2] });
    else if (last?.kind === "step" && (!line.trim() || /^\s/.test(line) || (!blank && !/^(#|\*\*|-|\*\s)/.test(line)) || fence)) last.text += `\n${line.replace(/^ {1,3}/, "")}`;
    else if (last?.kind === "text") last.text += `\n${line}`;
    else out.push({ kind: "text", text: line });
    blank = !line.trim();
  }
  return out.map((p) => ({ ...p, text: p.text.trimEnd() })).filter((p) => p.text.trim());
}

/** A step in one line, without its marks. */
const inWords = (text: string): string => {
  const line = text.split("\n")[0].replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
  return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line.replace(/:$/, "");
};

/** What the checklist begins with. One step is no list. */
export function todosOf(plan: string): TodoItem[] {
  const steps = partsOf(plan).filter((p) => p.kind === "step").slice(0, MOST);
  return steps.length > 1 ? steps.map((s, i) => ({ content: inWords(s.text), status: i ? "pending" : "in_progress" })) : [];
}

const words = (s: string): Set<string> => new Set(s.toLowerCase().match(/[\p{L}\p{N}.]{3,}/gu) ?? []);
function alike(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / Math.max(1, Math.min(a.size, b.size));
}

export type StepState = "todo" | "doing" | "done";

/**
 * How far each step is, by a checklist that may say it in other words: item by
 * item when there are as many, and otherwise each item with the step it is
 * most like.
 */
export function statesOf(steps: readonly string[], items: readonly { text: string; state: "todo" | "doing" | "done" | "failed" }[]): StepState[] {
  if (!items.length) return steps.map(() => "todo");
  const own: (typeof items)[number][][] = steps.map(() => []);
  if (items.length === steps.length) items.forEach((it, i) => own[i].push(it));
  else {
    const known = steps.map((s) => words(s));
    for (const it of items) {
      const mine = words(it.text);
      const like = known.map((k) => alike(mine, k));
      const best = Math.max(...like);
      if (best >= 0.5) own[like.indexOf(best)].push(it);
    }
  }
  return own.map((list) => (!list.length ? "todo" : list.every((i) => i.state === "done") ? "done" : list.some((i) => i.state !== "todo") ? "doing" : "todo"));
}

/**
 * What the model is told about a plan the person said yes to: the plan, if
 * they changed it, what they said to it, and that its steps are on the checklist already.
 */
export function approval(shown: string, given: { plan?: string; feedback?: string }, listed: boolean): { plan: string; words: string } {
  const plan = given.plan?.trim() || shown;
  const changed = plan.trim() !== shown.trim();
  return {
    plan,
    words:
      (changed ? `The user changed the plan and approved it. This is the plan now:\n\n${plan}\n\n` : "The user approved the plan. ") +
      (given.feedback?.trim() ? `They said this to it, which goes before what the plan says:\n\n${given.feedback.trim()}\n\n` : "") +
      (listed ? "Its steps are on your checklist already. " : ""),
  };
}
