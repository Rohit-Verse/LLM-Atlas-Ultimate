/**
 * What a reply did, in the order it did it, in a shape Chat and Code share.
 *
 * A reply is text and work, interleaved. Work between two pieces of text is
 * one group, shown as one quiet line ("Read 3 files, ran npm test") that opens
 * into its steps. Pure.
 */
import type { MessagePart } from "@/lib/agent-core/types";
import { describeToolCall, linesWritten, summarizeCalls, type StepStatus } from "./tool-display";

export interface ToolStep {
  kind: "tool";
  id: string;
  name: string;
  args: string;
  status: StepStatus;
  result?: string;
  display?: string;
  ms?: number;
  /** When it started, for a clock while it runs. */
  startedAt?: number;
  /** What it has printed so far, while it runs. */
  output?: string;
  /** Files it changed. */
  changes?: { path: string; before: string | null; after: string | null }[];
  /** What a sub-agent did. */
  children?: ToolStep[];
}

export interface ThinkingStep {
  kind: "thinking";
  id: string;
  text: string;
  ms?: number;
}

/** Something the app did or found, rather than the model: a check, a recovery. */
export interface NoteStep {
  kind: "note";
  id: string;
  tone: "info" | "good" | "bad";
  text: string;
  /** Shown when opened. */
  detail?: string;
}

export type Step = ToolStep | ThinkingStep | NoteStep;

export type Block =
  | { kind: "text"; id: string; text: string }
  | { kind: "steps"; id: string; steps: Step[] };

/** Add a step to the group at the end, or start one. */
export function pushStep(blocks: Block[], step: Step): void {
  const last = blocks[blocks.length - 1];
  if (last?.kind === "steps") last.steps.push(step);
  else blocks.push({ kind: "steps", id: `steps:${step.id}`, steps: [step] });
}

/** A message's parts as blocks. */
export function blocksOf(parts: readonly MessagePart[], output?: Record<string, string>): Block[] {
  const blocks: Block[] = [];
  parts.forEach((p, i) => {
    if (p.type === "text") {
      if (p.text.trim()) blocks.push({ kind: "text", id: `text:${i}`, text: p.text });
    } else if (p.type === "thinking") {
      if (p.text.trim()) pushStep(blocks, { kind: "thinking", id: `thinking:${i}`, text: p.text, ms: p.ms });
    } else if (p.type === "tool") {
      pushStep(blocks, {
        kind: "tool",
        id: p.id,
        name: p.name,
        args: p.arguments,
        status: p.status,
        result: p.result,
        display: p.display,
        ms: p.ms,
        output: output?.[p.id],
      });
    }
  });
  return blocks;
}

export const seconds = (ms: number) => Math.max(1, Math.round(ms / 1000));

/** "12s", "3m 05s", "1h 02m". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

export const isBusy = (s: Step) => s.kind === "tool" && (s.status === "writing" || s.status === "running");
export const hasFailed = (s: Step) => (s.kind === "tool" ? s.status === "error" : s.kind === "note" && s.tone === "bad");

/** One line for a finished group. */
export function groupLabel(steps: readonly Step[]): string {
  const calls = steps.filter((s): s is ToolStep => s.kind === "tool");
  const said = summarizeCalls(calls.map((c) => ({ name: c.name, arguments: c.args, status: c.status, display: c.display })));
  if (said) return said;
  const failed = calls.find((c) => c.status === "error");
  if (failed) {
    const { label, target } = stepLabel(failed);
    return target && !label.includes(":") ? `${label} ${target}` : label;
  }
  const thought = steps.reduce((n, s) => n + (s.kind === "thinking" ? (s.ms ?? 0) : 0), 0);
  if (steps.some((s) => s.kind === "thinking")) return thought >= 1000 ? `Thought for ${duration(thought)}` : "Thought";
  return steps.find((s): s is NoteStep => s.kind === "note")?.text ?? "Details";
}

/** What one step is doing or did, in words. */
export function stepLabel(step: ToolStep): { label: string; target?: string; mono?: boolean; extra?: string } {
  const v = describeToolCall({ name: step.name, arguments: step.args, result: step.result, status: step.status, display: step.display });
  const lines = step.status === "writing" ? linesWritten(step.args) : 0;
  return { label: v.label, target: v.target, mono: v.mono, extra: lines > 1 ? `${lines} lines` : undefined };
}

/**
 * The thought a model is on, as one line.
 *
 * Models think out loud in running text, some of them under headings. The last
 * heading says it best, else the last finished sentence. Never an unfinished
 * one: the line would change with every word. Nothing when it is not prose.
 */
export function currentThought(text: string): string | undefined {
  const tail = text.slice(-2_000);
  const lines = tail.split("\n").map((l) => l.trim());
  const heading = lines.map((l) => /^(?:\*\*([^*]{3,90})\*\*|#{1,4}\s+(.{3,90}))$/.exec(l)).filter(Boolean).pop();
  // A full stop only ends a sentence once something follows it, if just a space.
  const prose = lines.filter((l) => !/^[`|<{}[\]()/]|[;{}>]$/.test(l)).join(" ") + (/\s$/.test(tail) ? " " : "");
  const sentence = prose.match(/[A-Z"'“][^.!?]{8,}?[.!?](?=\s)/g)?.pop();
  const said = (heading?.[1] ?? heading?.[2] ?? sentence)?.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").replace(/[.:]$/, "").trim();
  if (!said) return undefined;
  return said.length > 110 ? `${said.slice(0, 108).replace(/\s+\S*$/, "")}…` : said;
}

/** What a group still working is doing right now. */
export function liveLabel(steps: readonly Step[]): string {
  const last = steps[steps.length - 1];
  if (!last || last.kind === "note") return "Working";
  if (last.kind === "thinking") return currentThought(last.text) ?? "Thinking";
  if (!isBusy(last)) return "Thinking";
  const { label, target, extra } = stepLabel(last);
  return [target ? `${label} ${target}` : label, extra].filter(Boolean).join(", ");
}
