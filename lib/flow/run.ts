/**
 * The order in which the steps of a flow run.
 *
 * A step starts the moment everything it reads is there, so what does not
 * depend on each other runs at the same time. How a step does its work is a
 * parameter (`work.ts` has the real one), so this can be tested without a model.
 */

import type { MessagePart } from "@/lib/agent-core/types";
import { inputsOf, type Flow, type FlowStep } from "./graph";

export type StepStatus = "waiting" | "running" | "done" | "failed" | "skipped" | "stopped";

export interface StepResult {
  status: StepStatus;
  /** What it wrote. */
  text: string;
  /** How it got there: thinking, tools, text, in order. */
  parts: MessagePart[];
  /** A check hands on the work it read, not what it said about it. */
  passes?: string;
  error?: string;
  /** Who answered, which may not be who was asked. */
  model?: string;
  /** What it is doing right now. */
  note?: string;
  ms?: number;
  startedAt?: number;
  /** Done a second time, after a check sent it back. */
  again?: boolean;
}

export type Results = Record<string, StepResult>;

export interface StepInput {
  title: string;
  text: string;
  /** The person's own words, rather than a step's work. */
  asked?: boolean;
}

export interface Outcome {
  text: string;
  parts: MessagePart[];
  model?: string;
  error?: string;
}

/** Never throws, except when it is stopped. */
export type Work = (
  step: FlowStep,
  inputs: StepInput[],
  o: { signal: AbortSignal; objections?: string; onParts: (parts: MessagePart[], text: string) => void; onNote: (note?: string) => void },
) => Promise<Outcome>;

const EMPTY: StepResult = { status: "waiting", text: "", parts: [] };

/** A check's answer starts with one of the two words. An answer that keeps to neither is not a yes. */
export function verdict(text: string): { ok: boolean; why: string } {
  const plain = text.replace(/[*_#`]/g, "").trim();
  const m = /^(approved|redo)\b[\s:.,;-]*/i.exec(plain) ?? /(?:^|\n)\s*(approved|redo)\b[\s:.,;-]*/i.exec(plain);
  if (!m) return { ok: false, why: plain };
  return { ok: m[1].toLowerCase() === "approved", why: plain.slice(m.index + m[0].length).trim() || plain.slice(0, m.index).trim() };
}

export async function runFlow(flow: Flow, o: { work: Work; signal: AbortSignal; kept?: Results; onChange: (id: string, r: StepResult) => void }): Promise<Results> {
  const all: Results = {};
  const set = (id: string, with_: Partial<StepResult>) => {
    all[id] = { ...(all[id] ?? EMPTY), ...with_ };
    o.onChange(id, all[id]);
  };
  const step = (id: string) => flow.steps.find((s) => s.id === id)!;
  const given = (id: string): StepInput => ({ title: step(id).title, text: all[id].passes ?? all[id].text, asked: step(id).kind === "question" || undefined });

  /** What it reads, and the question it all began with. */
  const reads = (id: string): StepInput[] => {
    const own = inputsOf(flow, id);
    const first = new Set<string>();
    const walk = (x: string) =>
      inputsOf(flow, x).forEach((y) => {
        if (step(y).kind === "question" && !own.includes(y)) first.add(y);
        walk(y);
      });
    walk(id);
    return [...first, ...own].map(given);
  };

  const once = async (s: FlowStep, objections?: string): Promise<boolean> => {
    const startedAt = Date.now();
    set(s.id, { status: "running", text: "", parts: [], error: undefined, note: undefined, startedAt, again: !!objections || undefined });
    try {
      const out = await o.work(s, reads(s.id), {
        signal: o.signal,
        objections,
        onParts: (parts, text) => !o.signal.aborted && set(s.id, { parts, text }),
        onNote: (note) => !o.signal.aborted && set(s.id, { note }),
      });
      const stopped = o.signal.aborted;
      const failed = !stopped && (!!out.error || !out.text.trim());
      set(s.id, {
        ...out,
        note: undefined,
        ms: Date.now() - startedAt,
        status: stopped ? "stopped" : failed ? "failed" : "done",
        error: failed ? (out.error ?? "The model sent nothing back.") : undefined,
      });
    } catch (e) {
      set(s.id, { note: undefined, ms: Date.now() - startedAt, ...(o.signal.aborted ? { status: "stopped" } : { status: "failed", error: (e as Error).message }) });
    }
    return all[s.id].status === "done";
  };

  const check = async (s: FlowStep): Promise<void> => {
    if (!(await once(s))) return;
    let v = verdict(all[s.id].text);
    const makers = inputsOf(flow, s.id).map(step).filter((x) => x.kind === "step");
    // The last ones to touch it. What they themselves read is not at fault here.
    const last = makers.filter((m) => !makers.some((x) => inputsOf(flow, x.id).includes(m.id)));
    if (!v.ok && last.length) {
      const redone = await Promise.all(last.map((m) => once(m, v.why)));
      if (!redone.every(Boolean)) {
        set(s.id, { status: o.signal.aborted ? "stopped" : "failed", text: v.why, error: "It sent the work back, and the second try did not finish." });
        return;
      }
      if (!(await once(s))) return;
      v = verdict(all[s.id].text);
    }
    set(s.id, v.ok ? { text: v.why || "Approved.", passes: last.map((m) => all[m.id].text).join("\n\n") || undefined } : { status: "failed", text: v.why, error: "Not approved, also after a second try." });
  };

  // Several checks may read one step, and it can only be redone by one of them at a time.
  let checks: Promise<void> = Promise.resolve();
  const started = new Map<string, Promise<void>>();
  const go = (s: FlowStep): Promise<void> => {
    let p = started.get(s.id);
    if (!p) {
      p = (async () => {
        const before = inputsOf(flow, s.id).map(step);
        await Promise.all(before.map(go));
        const kept = o.kept?.[s.id];
        if (kept?.status === "done") return set(s.id, kept);
        if (o.signal.aborted) return set(s.id, { ...EMPTY, status: "stopped" });
        if (before.some((b) => all[b.id].status !== "done")) return set(s.id, { ...EMPTY, status: "skipped" });
        if (s.kind === "question") return set(s.id, s.text.trim() ? { ...EMPTY, status: "done", text: s.text } : { ...EMPTY, status: "failed", error: "Write the question first." });
        if (s.kind === "check") return (checks = checks.then(() => check(s)));
        await once(s);
      })();
      started.set(s.id, p);
    }
    return p;
  };
  for (const s of flow.steps) if (!o.kept?.[s.id]) set(s.id, EMPTY);
  await Promise.all(flow.steps.map(go));
  return all;
}
