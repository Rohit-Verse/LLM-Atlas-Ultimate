/**
 * Which chat turns are running, held outside React.
 *
 * The flag, the meters and the abort controller used to be `useState` and a ref
 * inside the chat component. That tied a run's visible state to one mounted
 * component: leave the page and come back and the composer offered Send while a
 * reply was still streaming in, with the meters reset to zero. Here they are
 * keyed by conversation, so a run keeps its state wherever the user goes, and
 * two conversations can each have one.
 */
import { create } from "zustand";
import type { RepairState } from "@/lib/chat/artifact-repair";
import type { RoundReport } from "@/lib/research/run";

export interface RunMeters {
  rounds: number;
  maxRounds: number;
  spentUsd: number;
  maxUsd: number;
  /** Characters on the wire this round, after trimming. 0 between turns. */
  contextChars: number;
  /** What the run is held up by. `until` is when it tries again. */
  waiting?: { text: string; until?: number };
}

export interface RunClock {
  startedAt: number;
  elapsedMs: number;
}

export const EMPTY_RUN_METERS: RunMeters = {
  rounds: 0,
  maxRounds: 0,
  spentUsd: 0,
  maxUsd: 0,
  contextChars: 0,
};

export const EMPTY_RUN_CLOCK: RunClock = { startedAt: 0, elapsedMs: 0 };

export interface ResearchView {
  rounds: RoundReport[];
  done: boolean;
}

/** What goes on around an answer, before and after it is written. */
export interface RunSide {
  /** Searching before the answer starts, for a model that cannot search itself. */
  searching?: boolean;
  research?: ResearchView | null;
  /** The answer has ended, and what it made is still saved, tried out and mended. */
  settling?: boolean;
  repair?: RepairState | null;
  /** How long its instructions were. */
  systemChars?: number;
}

export const NOTHING_AROUND: RunSide = {};

/** The key for a turn that has no conversation yet. */
export const NO_CONVERSATION = "__none__";

/** Bounded: a runaway print loop must not put megabytes into a store. */
const MAX_PROGRESS_CHARS = 16_000;

interface ChatRunState {
  /**
   * conversation id → the assistant message being written. Present from the
   * moment something is asked; empty until there is a reply to write to.
   */
  running: Record<string, string>;
  meters: Record<string, RunMeters>;
  clocks: Record<string, RunClock>;
  /** conversation id → tool-call id → live output. */
  progress: Record<string, Record<string, string>>;
  side: Record<string, RunSide>;
  begin: (conversationId: string, asstId: string, ctrl: AbortController, meters: RunMeters) => void;
  /** What was being got ready now writes to this reply. Nothing if it is no longer the one registered. */
  write: (conversationId: string, asstId: string, ctrl: AbortController, meters: RunMeters) => void;
  /** Ends the run only if `ctrl` is still the one registered — a newer run is left alone. */
  end: (conversationId: string, ctrl: AbortController) => void;
  setMeters: (conversationId: string, update: (m: RunMeters) => RunMeters) => void;
  setClock: (conversationId: string, update: (c: RunClock) => RunClock) => void;
  appendProgress: (conversationId: string, callId: string, chunk: string) => void;
  setSide: (conversationId: string, change: RunSide) => void;
  /** Forget everything shown for a conversation. Used before its next run. */
  reset: (conversationId: string) => void;
}

/** Controllers are not state: nothing renders from them. */
const controllers = new Map<string, AbortController>();

export const useChatRunStore = create<ChatRunState>()((set) => ({
  running: {},
  meters: {},
  clocks: {},
  progress: {},
  side: {},

  begin(conversationId, asstId, ctrl, meters) {
    controllers.set(conversationId, ctrl);
    set((s) => ({
      running: { ...s.running, [conversationId]: asstId },
      meters: { ...s.meters, [conversationId]: meters },
      clocks: { ...s.clocks, [conversationId]: { startedAt: Date.now(), elapsedMs: 0 } },
      progress: { ...s.progress, [conversationId]: {} },
    }));
  },

  write(conversationId, asstId, ctrl, meters) {
    if (controllers.get(conversationId) !== ctrl) return;
    set((s) => ({ running: { ...s.running, [conversationId]: asstId }, meters: { ...s.meters, [conversationId]: meters } }));
  },

  end(conversationId, ctrl) {
    if (controllers.get(conversationId) !== ctrl) return;
    controllers.delete(conversationId);
    set((s) => {
      const { [conversationId]: _done, ...running } = s.running;
      return { running };
    });
  },

  setMeters(conversationId, update) {
    set((s) => ({
      meters: {
        ...s.meters,
        [conversationId]: update(s.meters[conversationId] ?? EMPTY_RUN_METERS),
      },
    }));
  },

  setClock(conversationId, update) {
    set((s) => ({
      clocks: {
        ...s.clocks,
        [conversationId]: update(s.clocks[conversationId] ?? EMPTY_RUN_CLOCK),
      },
    }));
  },

  appendProgress(conversationId, callId, chunk) {
    set((s) => {
      const forConv = s.progress[conversationId] ?? {};
      const prior = forConv[callId] ?? "";
      if (prior.length > MAX_PROGRESS_CHARS) return s;
      return {
        progress: { ...s.progress, [conversationId]: { ...forConv, [callId]: prior + chunk } },
      };
    });
  },

  setSide(conversationId, change) {
    set((s) => ({ side: { ...s.side, [conversationId]: { ...s.side[conversationId], ...change } } }));
  },

  reset(conversationId) {
    set((s) => {
      const { [conversationId]: _s, ...side } = s.side;
      const { [conversationId]: _m, ...meters } = s.meters;
      const { [conversationId]: _c, ...clocks } = s.clocks;
      const { [conversationId]: _p, ...progress } = s.progress;
      return { meters, clocks, progress, side };
    });
  },
}));

/** Stop a conversation's run. Returns whether there was one. */
export function stopRun(conversationId: string | null | undefined): boolean {
  if (!conversationId) return false;
  const ctrl = controllers.get(conversationId);
  ctrl?.abort();
  return !!ctrl;
}

/** The signal of a conversation's running turn, if one is running. */
export function runSignal(conversationId: string | null | undefined): AbortSignal | undefined {
  return conversationId ? controllers.get(conversationId)?.signal : undefined;
}

export function isRunning(conversationId: string | null | undefined): boolean {
  return !!conversationId && controllers.has(conversationId);
}
