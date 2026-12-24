/**
 * Noticing that an agent is going round in circles.
 *
 * Getting stuck is the most common way an open model fails a long task, and the
 * remedy that works is graduated: say so first, because a model told that its
 * call keeps returning the same thing usually changes course, and only end the
 * run when it does not.
 *
 * What counts as repetition is a call with the same arguments *and the same
 * answer* while nothing has changed in between. Running the tests again after an
 * edit is work; running them again without one is not. Any change to the project
 * therefore clears the record.
 *
 * Pure: one instance per run, told about each call as it finishes.
 */

export interface GuardCall {
  name: string;
  arguments: string;
}

export interface LoopGuardOptions {
  /** Same call, same answer, this many times: tell the model. */
  warnAt?: number;
  /** This many times: stop running it. */
  refuseAt?: number;
  /** Refusals before the run is ended. */
  maxRefusals?: number;
  /** Calls whose whole purpose is to look again (reading a running command). They get more room. */
  isPolling?: (name: string) => boolean;
  /** Lookups that answer the same as long as nothing changes. The second one is a repeat already, unless the first failed. */
  once?: (name: string) => boolean;
}

export interface LoopGuard {
  /** Whether `before` would refuse this call. Only looks; counts nothing. */
  repeats(call: GuardCall): boolean;
  /** Before a call runs. A string means do not run it; answer with this instead. */
  before(call: GuardCall): string | null;
  /** After it ran. A string is added to its result. */
  after(call: GuardCall, result: { content: string; isError?: boolean }, changed: boolean): string | null;
  /** Older answers were cut to save space: looking a second time is fair from now on. */
  trimmed(): void;
  /** After a round. A value ends the run, with the reason in words for the user. */
  verdict(): string | null;
}

/** Why the run ended, for the person. */
export const STUCK = "Atlas kept repeating the same step without getting anywhere, so it was stopped.";

/** Arguments with their keys in a fixed order, so order alone never hides a repeat. */
export function stableArgs(raw: string): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, sort(x)]),
          )
        : v;
  try {
    return JSON.stringify(sort(JSON.parse(raw || "{}")));
  } catch {
    return raw.trim();
  }
}

/** The shortest pattern of 2–4 calls that the end of the list repeats, and how often. */
export function repeatedCycle(keys: readonly string[]): { length: number; times: number } | null {
  for (let p = 2; p <= 4; p++) {
    const tail = keys.slice(-p);
    if (tail.length < p || new Set(tail).size < 2) continue;
    let times = 1;
    for (let at = keys.length - 2 * p; at >= 0; at -= p) {
      if (!tail.every((k, i) => keys[at + i] === k)) break;
      times++;
    }
    if (times >= 3) return { length: p, times };
  }
  return null;
}

/** Differences that say nothing: timings, addresses, dates. */
function answerKey(content: string): string {
  return content
    .slice(0, 4_000)
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|sec|seconds)\b/g, "#")
    .replace(/\d{1,2}:\d{2}:\d{2}(?:\.\d+)?/g, "#");
}

export function createLoopGuard(o: LoopGuardOptions = {}): LoopGuard {
  const warnAt = o.warnAt ?? 3;
  const refuseAt = o.refuseAt ?? 5;
  const maxRefusals = o.maxRefusals ?? 3;

  /** Identical call → how often it has given its last answer. */
  let seen = new Map<string, { answer: string; times: number; failed: boolean }>();
  /** Recent calls with their answers, for cycles. */
  let recent: string[] = [];
  /** Same failure from one tool, whatever the arguments. */
  let lastError = { key: "", times: 0 };
  let refusals = 0;
  let stop: string | null = null;
  /** Every answer so far is still in front of the model. */
  let whole = true;

  const limits = (name: string) => {
    const k = o.isPolling?.(name) ? 4 : 1;
    return { warn: warnAt * k, refuse: refuseAt * k };
  };
  const keyOf = (c: GuardCall) => `${c.name}:${stableArgs(c.arguments)}`;
  /** The answer this exact call keeps getting, once it has had it too often. */
  const worn = (c: GuardCall) => {
    const hit = seen.get(keyOf(c));
    if (!hit) return null;
    const most = whole && !hit.failed && o.once?.(c.name) ? 1 : limits(c.name).refuse;
    return hit.times >= most ? hit : null;
  };

  return {
    repeats: (call) => !!worn(call),

    before(call) {
      const hit = worn(call);
      if (!hit) return null;
      refusals++;
      if (refusals >= maxRefusals) stop = STUCK;
      return (
        `Not run: this exact ${call.name} call has already given ${hit.times === 1 ? "you its answer" : `the same answer ${hit.times} times`}, and nothing has changed since. ` +
        `Work with that answer, try something else, or tell the user what is blocking you.`
      );
    },

    after(call, result, changed) {
      if (changed) {
        seen = new Map();
        recent = [];
        lastError = { key: "", times: 0 };
        refusals = 0;
        return null;
      }
      const key = keyOf(call);
      const answer = answerKey(result.content);
      const prior = seen.get(key);
      const times = prior && prior.answer === answer ? prior.times + 1 : 1;
      seen.set(key, { answer, times, failed: !!result.isError });
      if (!o.isPolling?.(call.name)) {
        recent.push(`${key}→${answer.slice(0, 200)}`);
        if (recent.length > 32) recent.shift();
      }

      const errorKey = result.isError ? `${call.name}:${answer.slice(0, 160)}` : "";
      lastError = errorKey
        ? { key: errorKey, times: errorKey === lastError.key ? lastError.times + 1 : 1 }
        : { key: "", times: 0 };

      const { warn } = limits(call.name);
      if (times >= warn) {
        return `(This exact call has now returned the same result ${times} times. Try something different: read another file, change the approach, or explain what is blocking you.)`;
      }
      if (lastError.times >= warnAt) {
        return `(${call.name} has failed the same way ${lastError.times} times in a row. Repeating it will not help: find out why it fails, or use another tool.)`;
      }
      const cycle = repeatedCycle(recent);
      if (cycle) {
        if (cycle.times >= refuseAt) {
          stop = STUCK;
        }
        return `(You have repeated the same ${cycle.length} calls ${cycle.times} times and nothing has changed. Stop and rethink: what do you know now, and what has not been tried?)`;
      }
      return null;
    },

    trimmed: () => {
      whole = false;
    },

    verdict: () => stop,
  };
}
