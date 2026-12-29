/**
 * What to do when a model request fails partway through a run.
 *
 * A long task makes dozens of requests, most of them to free endpoints that are
 * rate limited or slow in turns. Ending the task on the first bad one meant a
 * twenty-step job rarely finished. So: wait and ask again when waiting can help,
 * move to another model when it cannot (or has not), and only then give up. The
 * loop keeps every finished round either way.
 *
 * One of these belongs to one run. It remembers which model the run has moved
 * to, so a later failure does not go back to the one that was down.
 *
 * Shared by Chat, Code and Ask Atlas. Pure apart from the timer.
 */

import { backoffMs, isTransient, sleep as realSleep } from "@/lib/chat/session/retry";
import type { Recovery, StreamFailure } from "./loop";

/** Asking again gives the same answer, whoever is asked: the user has to act. */
const HOPELESS = new Set(["bad_origin", "forbidden", "unauthorized", "invalid_request"]);

/** Tries at one model before moving to the next, when there is a next. */
const TRIES_WITH_FALLBACK = 2;
/** Tries at the only model there is. */
const TRIES_ALONE = 5;
/**
 * When the router has asked every free model in vain. Going through them again
 * from here would only ask the same ones, so there is nothing to move to: a
 * task under way waits a little and goes on, a new question is told at once.
 */
const PAUSES_MS = [20_000, 45_000];
/** Longest a provider may ask us to wait before another model is the better answer. */
const MAX_WAIT_MS = 20_000;
const MAX_WAIT_ALONE_MS = 60_000;

export interface RecoveryOptions {
  modelId: string;
  /**
   * Models to move to when this one cannot answer, best first. Asked only when
   * needed. The host decides what is fair: a run on a free model must never
   * move to one the user pays for.
   */
  fallbacks?: () => readonly string[];
  signal: AbortSignal;
  onWait?: (info: { modelId: string; delayMs: number; failure: StreamFailure; attempt: number }) => void;
  onSwitch?: (info: { from: string; to: string; failure: StreamFailure }) => void;
  random?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface RecoveryState {
  /** The model the next request should go to. */
  readonly modelId: string;
  /** `begun`: the run has finished steps already. */
  recover(failure: StreamFailure, attempt: number, begun?: boolean): Promise<Recovery>;
  /**
   * Another free model answered in its place. The run stays with that one: going
   * back would pay for the slow one's silence again at every step.
   */
  answeredBy(modelId: string): void;
}

export function createRecovery(o: RecoveryOptions): RecoveryState {
  const sleep = o.sleep ?? realSleep;
  const tried = new Set<string>([o.modelId]);
  let modelId = o.modelId;
  /** Failures in a row on the current model. */
  let failures = 0;
  let queue: string[] | null = null;

  const next = (): string | null => {
    queue ??= [...(o.fallbacks?.() ?? [])];
    for (const id of queue) if (!tried.has(id)) return id;
    return null;
  };

  return {
    get modelId() {
      return modelId;
    },
    answeredBy(id) {
      if (id === modelId) return;
      tried.add(id);
      modelId = id;
      failures = 0;
    },
    async recover(failure, attempt, begun = false) {
      if (attempt === 1) failures = 0;
      failures++;
      if (o.signal.aborted || (failure.code && HOPELESS.has(failure.code))) return "give_up";
      if (failure.code === "nobody_answered") {
        const delayMs = begun ? PAUSES_MS[failures - 1] : undefined;
        if (!delayMs) return "give_up";
        o.onWait?.({ modelId, delayMs, failure, attempt: failures });
        await sleep(delayMs, o.signal);
        return "retry";
      }

      // Our own connection dropped. It may come back; another model is no nearer.
      const offline = failure.code === "network_unreachable";
      const alternative = offline ? null : next();
      const asked = failure.retryAfterMs ?? 0;
      // A minute's allowance is soon there again. A day's is not worth sitting through.
      const refills = failure.code === "quota_exhausted" && asked > 0 && asked <= MAX_WAIT_ALONE_MS;
      const worthWaiting = offline || failure.code === "stalled" || refills || isTransient(failure);
      const tries = alternative ? TRIES_WITH_FALLBACK : TRIES_ALONE;
      const patient = asked <= (alternative ? MAX_WAIT_MS : MAX_WAIT_ALONE_MS);

      if (worthWaiting && failures < tries && patient) {
        // One that went quiet is asked again at once: waiting is what it did.
        const delayMs = Math.max(asked, failure.code === "stalled" ? 0 : backoffMs(failures, o.random));
        if (delayMs > 0) {
          o.onWait?.({ modelId, delayMs, failure, attempt: failures });
          await sleep(delayMs, o.signal);
        }
        return "retry";
      }
      if (alternative) {
        tried.add(alternative);
        const from = modelId;
        modelId = alternative;
        failures = 0;
        o.onSwitch?.({ from, to: alternative, failure });
        return "new_model";
      }
      return "give_up";
    },
  };
}

/** What a run is waiting for, as a status line. */
export const heldUpBy = (f: StreamFailure, name: string): string =>
  f.code === "nobody_answered" ? "None of the free models is answering right now" : `${name}: ${failureReason(f)}`;

/** Why a request failed, in a few words for a status line. */
export function failureReason(f: StreamFailure): string {
  if (f.code === "network_unreachable") return "the connection dropped";
  if (f.code === "stalled") return "it stopped responding";
  if (f.code === "rate_limited" || f.status === 429) return "it is rate limited right now";
  if (f.code === "overloaded" || f.status === 503) return "it is overloaded";
  if (/timed? ?out|timeout/i.test(`${f.code} ${f.message}`)) return "it took too long to answer";
  if (f.status === 404 || f.status === 410 || /not found|retired|deprecated|no longer/i.test(f.message)) return "its provider no longer serves it";
  if (/quota|exhaust|credit|payment/i.test(`${f.code} ${f.message}`)) return "its free allowance is used up for now";
  return "its provider returned an error";
}
