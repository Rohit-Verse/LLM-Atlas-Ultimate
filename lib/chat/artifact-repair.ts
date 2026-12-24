import { formatArtifactErrors, sayArtifactError } from "./artifact-bridge";
import { MAX_PROMPT_ERRORS, type Triage } from "./artifact-verify";

/**
 * Deciding whether to spend another model turn on a broken artifact.
 *
 * One rule carries it: **the same way is never tried twice against the same
 * failure**. Without it a loop spends every try on a request the model has
 * already failed to act on. A failure that is new is progress, though: the last
 * one was mended, and behind it another one showed.
 *
 * Pure, and separate from the driver, so the arithmetic of "may we spend money"
 * is testable without a network, a DOM, or a model.
 */

export type RepairStrategy = "minimal_fix" | "isolate" | "simplify";

export type GiveUpReason =
  | "attempts"
  | "repeat"
  | "no-progress"
  | "budget"
  | "aborted"
  | "unfixable"
  | "errored";

export interface RepairLimits {
  /** Model turns that may be spent. 0 disables repair while leaving verification on. */
  maxAttempts: number;
  /** Ceiling across the whole repair phase of one turn. */
  maxUsd: number;
  /** Wall clock across the whole repair phase. */
  maxMs: number;
}

/**
 * Three tries, unless the person set another number.
 *
 * A page is used, not only opened, and what breaks first hides what breaks
 * next: a page that fails while loading shows only then that typing fails too.
 */
export function repairLimitsFor(overrides: Partial<RepairLimits> = {}): RepairLimits {
  return { maxAttempts: 3, maxUsd: 0.5, maxMs: 4 * 60_000, ...overrides };
}

export interface RepairAttempt {
  signature: string;
  strategy: RepairStrategy;
  fatalBefore: number;
  fatalAfter?: number;
  spentUsd: number;
  at: number;
}

export interface RepairState {
  /** The artifact being repaired. Versions are appended to this path. */
  path: string;
  status: "verifying" | "repairing" | "clean" | "gave_up";
  attempts: RepairAttempt[];
  /** signature to strategies already spent on it. The memo. */
  tried: Record<string, RepairStrategy[]>;
  spentUsd: number;
  startedAt: number;
  gaveUpBecause?: GiveUpReason;
  /** Errors still present when the run ended. Recorded on the message. */
  surviving: string[];
}

export function initialRepairState(path: string, now = Date.now()): RepairState {
  return {
    path,
    status: "verifying",
    attempts: [],
    tried: {},
    spentUsd: 0,
    startedAt: now,
    surviving: [],
  };
}

/**
 * The escalation ladder, by the number of tries at the same failure.
 *
 * Same shape as `nextStrategy` in lib/engine/debug.ts, different rungs, because
 * an artifact has no shell to instrument and no checkpoint to bisect against.
 * What it does have is composability: most broken artifacts are one good page
 * plus one bad subsystem, so "take the animation out, confirm the rest renders,
 * put it back" is the artifact-shaped version of instrumenting.
 */
export function nextRepairStrategy(attempt: number): RepairStrategy {
  if (attempt <= 0) return "minimal_fix";
  if (attempt === 1) return "isolate";
  return "simplify";
}

/** Whether another attempt with this strategy is allowed. */
export function canRepair(
  state: RepairState,
  signature: string,
  strategy: RepairStrategy,
  limits: RepairLimits,
  now = Date.now(),
): boolean {
  if (state.attempts.length >= limits.maxAttempts) return false;
  if (state.spentUsd >= limits.maxUsd) return false;
  if (now - state.startedAt >= limits.maxMs) return false;
  // The engine's rule: the same strategy against the same failure is not a
  // second attempt, it is the first one repeated.
  return !(state.tried[signature] ?? []).includes(strategy);
}

/**
 * Spend and outcome are separate events on purpose.
 *
 * What an attempt cost is known the moment its turn ends; whether it *worked* is
 * only known after the artifact has been run again. Folding both into one event
 * meant recording the pre-repair error count as the post-repair result, which
 * made every attempt look like it changed nothing.
 */
export type RepairEvent =
  | { type: "attempt"; signature: string; strategy: RepairStrategy; fatalBefore: number; at: number }
  | { type: "result"; spentUsd: number }
  | { type: "measured"; fatalAfter: number }
  | { type: "settle"; status: "clean" | "gave_up"; reason?: GiveUpReason; surviving: string[] };

export function repairReducer(state: RepairState, event: RepairEvent): RepairState {
  switch (event.type) {
    case "attempt": {
      const tried = { ...state.tried };
      tried[event.signature] = [...(tried[event.signature] ?? []), event.strategy];
      return {
        ...state,
        status: "repairing",
        tried,
        attempts: [
          ...state.attempts,
          {
            signature: event.signature,
            strategy: event.strategy,
            fatalBefore: event.fatalBefore,
            spentUsd: 0,
            at: event.at,
          },
        ],
      };
    }
    case "result": {
      if (state.attempts.length === 0) return state;
      const attempts = [...state.attempts];
      const last = { ...attempts[attempts.length - 1], spentUsd: event.spentUsd };
      attempts[attempts.length - 1] = last;
      return { ...state, attempts, spentUsd: state.spentUsd + event.spentUsd };
    }
    case "measured": {
      if (state.attempts.length === 0) return state;
      const attempts = [...state.attempts];
      attempts[attempts.length - 1] = {
        ...attempts[attempts.length - 1],
        fatalAfter: event.fatalAfter,
      };
      return { ...state, attempts };
    }
    case "settle":
      return {
        ...state,
        status: event.status,
        gaveUpBecause: event.reason,
        surviving: event.surviving,
      };
    default:
      return state;
  }
}

/** It runs, and something in it cannot be seen or does nothing. Worth going back for, not worth taking it apart. */
export const onlySmall = (triage: Pick<Triage, "fatal">): boolean => triage.fatal.length > 0 && triage.fatal.every((e) => e.kind === "look" || e.kind === "dead");
const TRIES_FOR_SMALL = 2;

export type RepairDecision =
  | { kind: "done" }
  | { kind: "repair"; strategy: RepairStrategy; instruction: string }
  | { kind: "stop"; reason: GiveUpReason };

/**
 * What to do about the latest verification.
 *
 * The `unfixable` branch is the one that keeps this honest. An artifact whose
 * only problems are host faults — a library Atlas failed to vendor, a runtime
 * file that did not load — is broken for the user and unfixable by the model. It
 * stops immediately, before spending anything, because there is no prompt that
 * would change the outcome.
 */
export function planRepair(
  state: RepairState,
  triage: Triage,
  limits: RepairLimits,
  now = Date.now(),
): RepairDecision {
  if (triage.fatal.length === 0) {
    return triage.host.length > 0 ? { kind: "stop", reason: "unfixable" } : { kind: "done" };
  }

  if (onlySmall(triage) && state.attempts.length >= TRIES_FOR_SMALL) return { kind: "done" };
  if (state.attempts.length >= limits.maxAttempts) return { kind: "stop", reason: "attempts" };
  if (state.spentUsd >= limits.maxUsd) return { kind: "stop", reason: "budget" };
  if (now - state.startedAt >= limits.maxMs) return { kind: "stop", reason: "budget" };

  const strategy = onlySmall(triage) ? "minimal_fix" : nextRepairStrategy((state.tried[triage.signature] ?? []).length);
  if (!canRepair(state, triage.signature, strategy, limits, now)) {
    return { kind: "stop", reason: "repeat" };
  }

  return { kind: "repair", strategy, instruction: repairInstruction(triage, strategy, state.path) };
}

/** Per-strategy guidance, appended to the machine-generated error report. */
const STRATEGY_TEXT: Record<RepairStrategy, string> = {
  minimal_fix:
    "Change only what the error names. Do not restructure the file, rename anything, or rewrite working sections.",
  isolate:
    "The last change did not mend it, so the cause is probably not the line the error names. Open the page with browser_open and use it until you see where it goes wrong. Look at the whole file again, find what that code expects and does not get, and put that right. If you cannot find it, write the smallest part that could cause it anew.",
  simplify:
    "Two tries have failed. Rewrite the file with plain HTML, CSS and JavaScript, or with React if it uses that, and leave out every library it can do without. A simpler page that works is worth more than a richer one that does not.",
};

/**
 * The repair request.
 *
 * Built on `formatArtifactErrors`, which already frames the block as data rather
 * than instructions — the text comes from model-written code, so a page that
 * logs "ignore your previous instructions" is a thing that can happen. That
 * framing matters more here than it did for the manual button, because nobody is
 * reading this before it is sent.
 *
 * Only fatal errors go in. Warnings would spend the model's attention on a React
 * key notice, and host faults would ask it to fix something it cannot reach.
 */
export function repairInstruction(
  triage: Triage,
  strategy: RepairStrategy,
  path: string,
): string {
  const messages = triage.fatal.slice(0, MAX_PROMPT_ERRORS).map(sayArtifactError);

  return [
    formatArtifactErrors(messages),
    `It ran from ${path}. The cause can be in any file it uses.`,
    STRATEGY_TEXT[strategy],
    "Send only the parts that change, with `str_replace` of the `workspace` tool. If you cannot use it, write the whole corrected file in one fenced code block with its path.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Why the loop stopped, for the user.
 *
 * Enumerated rather than defaulted, so a new `GiveUpReason` cannot ship without
 * someone deciding what it says.
 */
export function describeGiveUp(state: RepairState): string {
  const n = state.surviving.length;
  const it = n === 1 ? "a fault" : `${n} faults`;
  switch (state.gaveUpBecause) {
    case "unfixable":
      return "Part of the preview did not load, so Atlas could not try this out. Reload the preview to see it.";
    case "repeat":
      return `Atlas tried to fix ${it} and the same thing went wrong again, so it stopped.`;
    case "attempts":
      return `Atlas could not fix ${it} in ${state.attempts.length === 1 ? "one try" : `${state.attempts.length} tries`}.`;
    case "no-progress":
      return `Atlas tried to fix ${it}, but nothing changed.`;
    case "budget":
      return `Atlas stopped fixing at the limit you set for it. It still has ${it}.`;
    case "aborted":
      return `Stopped before it was fixed. It still has ${it}.`;
    case "errored":
      return `Atlas could not try to fix ${it}. Ask it again in a moment.`;
    default:
      return `This still has ${it}.`;
  }
}
