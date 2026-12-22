/**
 * Trying a turn again when the failure was the network's, not the request's.
 *
 * The router already fails over across routes inside one request. What it
 * cannot recover from is the request itself not getting through — a dropped
 * connection, a 503 from the edge, every route rate-limited at once. Those
 * clear up on their own within seconds, and a reply that says "upstream error"
 * when waiting three seconds would have answered is a failure the user should
 * never have seen.
 *
 * Only a turn that produced nothing is retried. Once text has been shown or a
 * tool has run, a second attempt would either duplicate work with side effects
 * or replace an answer the user has started reading.
 */

/** How a turn failed, as `runChatTurn` saw it. */
export interface TurnFailure {
  message: string;
  /** The router's error code, when it sent one. */
  code?: string;
  /** The HTTP status, when the request itself was refused. */
  status?: number;
  /** A thrown network error rather than a reported one. */
  network?: boolean;
}

/** Codes that mean "try again shortly", as opposed to "this will never work". */
const TRANSIENT_CODES = new Set([
  "rate_limited",
  "upstream_error",
  "all_routes_failed",
  "all_routes_timed_out",
  "timeout",
  "overloaded",
]);

const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Whether waiting and asking again could change the answer.
 *
 * Deliberately narrow. A missing key, an exhausted quota, an invalid request or
 * a context overflow fail identically on the second attempt, and retrying them
 * only delays the message that tells the user what to do.
 */
export function isTransient(f: TurnFailure): boolean {
  if (f.code) return TRANSIENT_CODES.has(f.code);
  if (f.status != null) return TRANSIENT_STATUS.has(f.status);
  if (f.network) return true;
  return /\b(network|fetch failed|failed to fetch|ECONNRESET|socket hang up|timed? ?out)\b/i.test(
    f.message,
  );
}

export const MAX_TURN_ATTEMPTS = 3;

/**
 * The wait before attempt `attempt + 1`, where `attempt` counts from 1.
 *
 * 1.5s then 4s, with up to 25% jitter so two tabs that failed together do not
 * retry together.
 */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(1_500 * Math.pow(2.6, attempt - 1), 15_000);
  return Math.round(base * (1 + random() * 0.25));
}

/** Resolves after `ms`, or rejects with an AbortError the moment `signal` fires. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface RetryPlan {
  /** Whether to try again. */
  retry: boolean;
  /** How long to wait first, when retrying. */
  delayMs: number;
}

/** The whole decision, in one place where it can be tested. */
export function planRetry(
  outcome: { failure?: TurnFailure; produced: boolean; aborted: boolean },
  attempt: number,
  maxAttempts = MAX_TURN_ATTEMPTS,
  random?: () => number,
): RetryPlan {
  const no = { retry: false, delayMs: 0 };
  if (!outcome.failure || outcome.produced || outcome.aborted) return no;
  if (attempt >= maxAttempts) return no;
  if (!isTransient(outcome.failure)) return no;
  return { retry: true, delayMs: backoffMs(attempt, random) };
}
