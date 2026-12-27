/**
 * What running chats wait for a person to decide: a question, a plan, a call
 * to allow.
 *
 * Held by conversation and outside React, like the run itself. It used to be
 * component state, so going to another page threw the question away and left
 * the run waiting for an answer nobody could give any more.
 *
 * Asks wait in line. One is on screen at a time and an answer goes to that one
 * by its id, so it is never unclear what was approved.
 */
import { create } from "zustand";
import type { ApprovalAnswer } from "@/lib/agent-core/gate";
import type { PendingApproval } from "@/lib/mcp/approval";

export interface PlanDecision {
  approved: boolean;
  /** The plan as they left it. They may have changed it before their yes. */
  plan?: string;
  /** What the person wants different, also beside a yes. */
  feedback?: string;
}

export type Ask =
  | { id: string; kind: "question"; question: string; options?: string[] }
  | { id: string; kind: "plan"; plan: string }
  | { id: string; kind: "approval"; pending: PendingApproval };

type Kind = Ask["kind"];
type AskOf<K extends Kind> = Extract<Ask, { kind: K }>;

interface Answers {
  question: string;
  plan: PlanDecision;
  approval: ApprovalAnswer;
}

/** What Stop answers: nothing, not yet, no. */
const NOBODY: Answers = { question: "", plan: { approved: false }, approval: false };

interface AsksState {
  /** Conversation id to what it waits for, oldest first. */
  waiting: Record<string, Ask[]>;
}

export const useAsksStore = create<AsksState>()(() => ({ waiting: {} }));

/** Not state: nothing renders from them. */
const resolvers = new Map<string, (answer: unknown) => void>();
let count = 0;

function settle(chat: string, id: string, answer: unknown): void {
  const resolve = resolvers.get(id);
  if (!resolve) return;
  resolvers.delete(id);
  useAsksStore.setState((s) => {
    const { [chat]: list = [], ...rest } = s.waiting;
    const left = list.filter((a) => a.id !== id);
    return { waiting: left.length ? { ...rest, [chat]: left } : rest };
  });
  resolve(answer);
}

/** Put something to the person and wait. Stopping the run counts as no answer. */
export function ask<K extends Kind>(chat: string, what: Omit<AskOf<K>, "id"> & { kind: K }, signal?: AbortSignal): Promise<Answers[K]> {
  if (signal?.aborted) return Promise.resolve(NOBODY[what.kind]);
  const id = `ask-${++count}`;
  return new Promise((resolve) => {
    const stopped = () => settle(chat, id, NOBODY[what.kind]);
    resolvers.set(id, (answer) => {
      signal?.removeEventListener("abort", stopped);
      resolve(answer as Answers[K]);
    });
    signal?.addEventListener("abort", stopped, { once: true });
    useAsksStore.setState((s) => ({ waiting: { ...s.waiting, [chat]: [...(s.waiting[chat] ?? []), { ...what, id } as unknown as Ask] } }));
  });
}

export function answerAsk<K extends Kind>(chat: string, open: AskOf<K>, answer: Answers[K]): void {
  settle(chat, open.id, answer);
}

/** `forAll` when the person said "always" or "never": the same tool further back gets the same answer. */
export function answerApproval(chat: string, open: AskOf<"approval">, allowed: ApprovalAnswer, forAll = false): void {
  const same = forAll
    ? (useAsksStore.getState().waiting[chat] ?? []).filter(
        (a) => a.kind === "approval" && a.id !== open.id && a.pending.connectorId === open.pending.connectorId && a.pending.toolName === open.pending.toolName,
      )
    : [];
  settle(chat, open.id, allowed);
  for (const a of same) settle(chat, a.id, allowed);
}
