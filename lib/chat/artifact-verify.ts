import { buildArtifactDoc, type VerifyTarget } from "./artifact-doc";
import type { Transform } from "./artifact-bundle";
import { sayArtifactError, type ArtifactRuntimeError } from "./artifact-bridge";
import { placed } from "./page-place";

/**
 * Deciding what an artifact's errors mean, and who can fix them.
 *
 * The model can write an artifact but has never been able to find out whether it
 * runs. This module is the half of that answer which does not need a DOM: given
 * what a frame reported, which of it is a real failure, which is noise, and which
 * is Atlas's own fault.
 *
 * The last of those three is the one that matters most, and it is easy to leave
 * out. When a library that is served from here does not load, the page is broken
 * to the person and right to the model. Asking for a repair then costs money
 * every time and never ends, because there is nothing to change.
 */

/** The longest a loaded page is used before concluding. It says itself when it is done, which is mostly much sooner. */
export const VERIFY_SETTLE_MS = 5000;
/** Ceiling from insertion to resolution, for a document that never fires `load`. */
export const VERIFY_TIMEOUT_MS = 6000;
/** Errors quoted into a repair prompt. Beyond this they stop adding information. */
export const MAX_PROMPT_ERRORS = 5;

export type Severity = "fatal" | "host" | "warning";

export interface Classified extends ArtifactRuntimeError {
  severity: Severity;
}

export interface Triage {
  /** The model's fault, and worth spending a turn on. */
  fatal: Classified[];
  /** Atlas's fault. Never worth a turn — there is nothing for the model to fix. */
  host: Classified[];
  /** Shown, never repaired. */
  warnings: Classified[];
  /** Stable key over the fatal set. The repair memo is keyed on this. */
  signature: string;
  /** One-liners for `artifactErrors` and the panel's error strip. */
  messages: string[];
}

/** What a document run reported. Returned by the DOM harness. */
export interface DocRun {
  errors: ArtifactRuntimeError[];
  /** The document as it ran, when it is not the one that was handed in: its libraries may have been written into it. */
  doc?: string;
  /** No `load` inside the timeout. The page is hung, not clean. */
  timedOut: boolean;
  aborted: boolean;
  /** No DOM available. Nothing was verified; do not treat as a pass. */
  skipped: boolean;
  elapsedMs: number;
}

export type DocRunner = (doc: string) => Promise<DocRun>;

// ── Classification ──────────────────────────────────────────────────────────

/** One of the files served from here did not arrive. */
const RUNTIME_DOWN = /could not load <\w+> \S*\/artifact-runtime\//i;

/**
 * Failures of Atlas, not of the page.
 *
 * An `import` of something that is not here is found while the page is put
 * together, and said in other words. So a module that cannot be resolved while
 * it runs is a library that is here and did not load.
 */
export const HOST_PATTERNS: RegExp[] = [/cannot resolve module ['"]([^'"./][^'"]*)['"]/i, RUNTIME_DOWN];

/** What a page meets because a preview has no network. Mending it would take the real data out of a page that is right. */
const NO_NETWORK = /The preview has no network/;

/** Crashes. The page is broken and the model wrote the reason. */
export const FATAL_PATTERNS: RegExp[] = [
  /\b(ReferenceError|TypeError|SyntaxError|RangeError)\b/,
  /\bis not defined\b/,
  /\bis not a function\b/,
  /\bis not iterable\b/,
  /Cannot read propert/i,
  /Cannot access ['"][^'"]+['"] before initialization/i,
  /Unexpected (token|identifier|end of input)/i,
  /Minified React error #\d+/,
  /Objects are not valid as a React child/,
  /Rendered (more|fewer) hooks/,
  /Maximum update depth exceeded/,
  /Too many re-renders/,
];

/**
 * `console.error` lines that really are a crash.
 *
 * Everything else logged through `console.error` defaults to a warning, and that
 * default is the crux of the whole triage. `console.error` is a library's
 * opinion, not a failure: React logs key warnings and `validateDOMNesting`
 * through it, Recharts complains about a zero-width container through it. Paying
 * a model turn for those would make almost every artifact cost twice.
 *
 * It also shrinks the prompt-injection surface. Artifact code is model-written
 * and its console output ends up in a prompt, so a page that logs "ignore your
 * previous instructions" is a thing that can happen. Only text matching one of
 * these ever reaches the model.
 */
export const FATAL_CONSOLE_PATTERNS: RegExp[] = [
  /^\s*Uncaught\b/,
  /The above error occurred in/,
  /Consider adding an error boundary/,
];

/** Noise that must never spend a turn, even though it matches something above. */
export const BENIGN_PATTERNS: RegExp[] = [
  /Download the React DevTools/,
  /Each child in a list should have a unique ["']key["']/,
  /validateDOMNesting/,
  /React does not recognize the/,
  /Support for defaultProps will be removed/,
  /findDOMNode is deprecated/,
  /\[Violation\]/,
  /width\(0\) and height\(0\) of chart should be greater than 0/,
  /Warning: ReactDOM\.render is no longer supported/,
  // Sound that waits for the first click, and layout that settles by itself.
  /play\(\)|AudioContext was not allowed|ResizeObserver loop/,
];

/** A `<script>` or `<link>` failing is fatal; a decorative `<img>` is not. */
const FATAL_RESOURCE = /could not load <(script|link)>/i;

export function classifyArtifactError(e: ArtifactRuntimeError): Severity {
  const m = e.message;

  // Host first: `Cannot resolve module 'framer-motion'` also matches nothing
  // else, but `React is not defined` would otherwise be caught as fatal.
  for (const re of HOST_PATTERNS) if (re.test(m)) return "host";

  if (NO_NETWORK.test(m) || BENIGN_PATTERNS.some((re) => re.test(m))) return "warning";

  switch (e.kind) {
    case "bundle":
      return "fatal";
    case "blank":
    case "look":
    case "dead":
      return "fatal";
    case "timeout":
      return "fatal";
    case "resource":
      return FATAL_RESOURCE.test(m) ? "fatal" : "warning";
    case "console":
      return FATAL_CONSOLE_PATTERNS.some((re) => re.test(m)) ? "fatal" : "warning";
    default:
      return FATAL_PATTERNS.some((re) => re.test(m)) ? "fatal" : "warning";
  }
}

// ── Signature ───────────────────────────────────────────────────────────────

/**
 * A stable key for a set of fatal errors.
 *
 * Line numbers are stripped because they move: a model that "fixes" an error by
 * adding a line above it produces the same failure at a different position, and
 * a signature that treated those as different failures would let the repair loop
 * retry the same mistake until it ran out of attempts. React error numbers are
 * kept — they are the identity of the error, not incidental detail.
 */
export function errorSignature(errors: ArtifactRuntimeError[]): string {
  const parts = errors
    .map((e) =>
      e.message
        .toLowerCase()
        .replace(/\(line \d+\)/g, "")
        .replace(/:\d+:\d+/g, "")
        .replace(/\bline \d+\b/g, "")
        .replace(/0x[0-9a-f]+/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .sort();
  return [...new Set(parts)].join(" | ").slice(0, 200);
}

// ── Triage ──────────────────────────────────────────────────────────────────

export interface TriageOptions {
  /** Build failures, which never reached a frame. */
  bundleErrors?: string[];
  /** The document never finished loading. */
  timedOut?: boolean;
}

export function triageArtifactErrors(
  errors: ArtifactRuntimeError[],
  opts: TriageOptions = {},
): Triage {
  const all: Classified[] = [];

  for (const raw of opts.bundleErrors ?? []) {
    all.push({ kind: "bundle", message: raw, severity: "fatal" });
  }

  // Without its library, a page fails in ways that look like its own.
  const down = errors.some((e) => RUNTIME_DOWN.test(e.message));
  for (const e of errors) all.push({ ...e, severity: down && /is not defined|of undefined/.test(e.message) ? "host" : classifyArtifactError(e) });

  // A page that never fired `load` reported nothing, and "reported nothing" must
  // not read as "clean" — a module graph stuck in an infinite loop at import time
  // is the worst false pass available.
  if (opts.timedOut && all.length === 0) {
    all.push({
      kind: "timeout",
      message:
        "The artifact never finished loading. Something in the top level of the code did not return — check for an infinite loop or a synchronous wait before the first render.",
      severity: "fatal",
    });
  }

  const seen = new Set<string>();
  const unique = all.filter((e) => {
    // Once is enough, with the first step that brought it about.
    const k = `${e.kind}:${e.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const fatal = unique.filter((e) => e.severity === "fatal");
  return {
    fatal,
    host: unique.filter((e) => e.severity === "host"),
    warnings: unique.filter((e) => e.severity === "warning"),
    signature: errorSignature(fatal),
    messages: unique.map(sayArtifactError),
  };
}

// ── Verification ────────────────────────────────────────────────────────────

export interface VerifyResult extends Triage {
  /** False when a document was built but never run (a build failure). */
  ran: boolean;
  elapsedMs: number;
}

export interface VerifyInput {
  target: VerifyTarget;
  origin: string;
  /** The error shim, the storage stub, and what uses the page. */
  head: string;
  transform?: Transform;
}

/**
 * Build the artifact, run it, and say what broke.
 *
 * `null` means there was nothing to verify — prose, a deck, a diagram, or an
 * artifact still streaming. The runner is injected so this stays node-testable;
 * the browser passes the offscreen-frame harness.
 */
export async function verifyArtifact(
  input: VerifyInput,
  run: DocRunner,
): Promise<VerifyResult | null> {
  const { target, origin, head, transform } = input;

  const built = buildArtifactDoc({
    files: target.files,
    entry: target.entry,
    artifact: target.artifact,
    origin,
    head,
    transform,
  });

  if (built.errors.length) {
    // It never ran, so there is nothing to wait for and no frame to create.
    return { ...triageArtifactErrors([], { bundleErrors: built.errors }), ran: false, elapsedMs: 0 };
  }
  if (!built.doc) return null;

  const outcome = await run(built.doc);
  // A skipped run verified nothing. Reporting it as clean would let the caller
  // conclude the artifact works on a machine that never rendered it.
  if (outcome.skipped || outcome.aborted) return null;

  return {
    // Build warnings ride the same channel as what the frame reported, and stay
    // fatal in the triage sense — a page missing its stylesheet rendered, so it
    // is not a build failure, but it is still unfinished and the model is the
    // one who can finish it. Severity here means "worth a repair turn", not
    // "the preview is blank".
    ...triageArtifactErrors(outcome.errors.map((e) => placed(e, outcome.doc ?? built.doc, target.files, target.entry)), {
      timedOut: outcome.timedOut,
      bundleErrors: built.warnings,
    }),
    ran: true,
    elapsedMs: outcome.elapsedMs,
  };
}
