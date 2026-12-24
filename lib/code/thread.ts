/**
 * An Atlas Code conversation as it is read: turns, and inside each turn text
 * and work in the order they happened.
 *
 * The store keeps an append-only trace of small events. This turns it into
 * what the screen shows, and keeps the identity of everything that did not
 * change, so a reply being written redraws its last line and not the
 * conversation. Pure.
 */
import type { TurnReport } from "@/lib/code/engine/turn";
import type { TraceEvent } from "@/lib/engine/types";
import type { Block, Step, ToolStep } from "@/lib/conversation/steps";

export type TurnItem =
  | Block
  | { kind: "plan"; id: string; plan: string; status: "pending" | "approved" | "rejected"; feedback?: string }
  | { kind: "question"; id: string; question: string; answer?: string }
  /** Something the person added while the agent worked. */
  | { kind: "said"; id: string; text: string; about?: string[] }
  | { kind: "compacted"; id: string; before: number; after: number }
  | { kind: "error"; id: string; text: string }
  /** The reviewer found something. */
  | { kind: "review"; id: string; text: string; modelId: string }
  | { kind: "report"; id: string; report: TurnReport };

export interface Turn {
  id: string;
  /** Null for what happened before anyone said anything. */
  said: string | null;
  /** What was pointed at with it, by name. */
  about?: string[];
  items: TurnItem[];
}

/** Calls whose effect is on screen in a form of its own. */
const ELSEWHERE = new Set(["todo_write", "ask_user", "exit_plan_mode"]);

const steps = new WeakMap<TraceEvent, Step | null>();

/** The step an event is, or null when it is not one. Remembered per event, which never changes in place. */
function stepOf(ev: TraceEvent): Step | null {
  let s = steps.get(ev);
  if (s === undefined) {
    s = makeStep(ev);
    steps.set(ev, s);
  }
  return s;
}

function makeStep(ev: TraceEvent): Step | null {
  switch (ev.kind) {
    case "assistant":
      return ev.reasoning.trim() ? { kind: "thinking", id: `${ev.id}:thinking`, text: ev.reasoning, ms: ev.thoughtMs } : null;
    case "tool": {
      if (ELSEWHERE.has(ev.name) && ev.status !== "error") return null;
      const busy = ev.status === "running" || ev.status === "writing";
      const step: ToolStep = {
        kind: "tool",
        id: ev.id,
        name: ev.name,
        args: ev.args,
        status: ev.status,
        result: ev.result,
        display: busy ? undefined : ev.display,
        // While it runs, what it says about itself is its output so far.
        output: busy ? ev.display : undefined,
        startedAt: ev.startedAt,
        ms: ev.startedAt && ev.endedAt ? ev.endedAt - ev.startedAt : undefined,
      };
      const changes = ev.changes ?? (ev.change ? [ev.change] : []);
      if (changes.length) step.changes = changes.map((c) => ({ path: c.path, before: c.before, after: c.after }));
      if (ev.steps?.length)
        step.children = ev.steps.map((c, i) => ({
          kind: "tool",
          id: `${ev.id}:${i}`,
          name: c.name,
          args: c.args,
          status: c.isError ? "error" : "done",
          display: c.display,
        }));
      return step;
    }
    case "system":
      return ev.tone === "info" ? { kind: "note", id: ev.id, tone: "info", text: ev.text } : null;
    case "verdict": {
      const v = ev.verdict;
      return {
        kind: "note",
        id: ev.id,
        tone: v.pass ? "good" : "bad",
        text: `${v.command} ${v.pass ? "passed" : "failed"}`,
        detail: v.evidence,
      };
    }
    case "review":
      return ev.outcome === "pass" ? { kind: "note", id: ev.id, tone: "good", text: "Reviewed the changes, no problems found", detail: reviewText(ev.text) } : null;
    case "changeset":
      return { kind: "note", id: ev.id, tone: "info", text: `${ev.status === "reverted" ? "Reverted" : "Kept"} the changes from “${ev.label}”` };
    default:
      return null;
  }
}

/** The reviewer ends with a line for the engine, not for people. */
function reviewText(text: string): string {
  return text.replace(/\n?REVIEW:\s*(pass|concerns)\s*$/i, "").trim();
}

const texts = new WeakMap<TraceEvent, Block>();
function textOf(ev: Extract<TraceEvent, { kind: "assistant" }>): Block | null {
  if (!ev.text.trim()) return null;
  let b = texts.get(ev);
  if (!b) {
    b = { kind: "text", id: ev.id, text: ev.text };
    texts.set(ev, b);
  }
  return b;
}

const others = new WeakMap<TraceEvent, TurnItem | null>();
function otherOf(ev: TraceEvent): TurnItem | null {
  let item = others.get(ev);
  if (item === undefined) {
    item = makeOther(ev);
    others.set(ev, item);
  }
  return item;
}

function makeOther(ev: TraceEvent): TurnItem | null {
  switch (ev.kind) {
    case "system":
      return ev.tone === "error" ? { kind: "error", id: ev.id, text: ev.text } : null;
    case "plan":
      return { kind: "plan", id: ev.id, plan: ev.plan, status: ev.status, feedback: ev.feedback };
    case "question":
      return { kind: "question", id: ev.id, question: ev.question, answer: ev.answer };
    case "steering":
      return { kind: "said", id: ev.id, text: ev.text, about: ev.about };
    case "compaction":
      return { kind: "compacted", id: ev.id, before: ev.beforeTokens, after: ev.afterTokens };
    case "review":
      return ev.outcome === "concerns" ? { kind: "review", id: ev.id, text: reviewText(ev.text), modelId: ev.modelId } : null;
    case "report":
      return ev.report.files.length || ev.report.verdicts.length ? { kind: "report", id: ev.id, report: ev.report } : null;
    default:
      return null;
  }
}

/** The items of one turn. `was` is the same turn a moment ago: groups that did not change are kept. */
function itemsOf(events: readonly TraceEvent[], was: readonly TurnItem[]): TurnItem[] {
  const items: TurnItem[] = [];
  let group: Step[] = [];
  const close = () => {
    if (!group.length) return;
    const id = `steps:${group[0].id}`;
    const old = was[items.length];
    const same = old?.kind === "steps" && old.id === id && old.steps.length === group.length && old.steps.every((s, i) => s === group[i]);
    items.push(same ? old : { kind: "steps", id, steps: group });
    group = [];
  };
  for (const ev of events) {
    const step = stepOf(ev);
    if (step) group.push(step);
    const item = ev.kind === "assistant" ? textOf(ev) : otherOf(ev);
    if (item) {
      close();
      items.push(item);
    }
  }
  close();
  return items;
}

/** A reader of one conversation's trace. Keep one per conversation on screen. */
export function threadReader(): (trace: readonly TraceEvent[]) => Turn[] {
  let last: { events: TraceEvent[]; turn: Turn }[] = [];
  return (trace) => {
    const groups: TraceEvent[][] = [];
    for (const ev of trace) {
      if (ev.kind === "user" || !groups.length) groups.push([]);
      groups[groups.length - 1].push(ev);
    }
    last = groups.map((events, i) => {
      const was = last[i];
      if (was && was.events.length === events.length && was.events.every((e, j) => e === events[j])) return was;
      const first = events[0];
      const said = first.kind === "user" ? first.text : null;
      const same = was?.turn.id === first.id ? was.turn.items : [];
      return { events, turn: { id: first.id, said, about: first.kind === "user" ? first.about : undefined, items: itemsOf(said === null ? events : events.slice(1), same) } };
    });
    return last.map((x) => x.turn);
  };
}
