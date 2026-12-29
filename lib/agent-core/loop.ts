import type { ToolDef } from "@/lib/router";
import { normalizeImageUrl } from "@/lib/router/images";
import { MAX_CONTINUATIONS, RESUME_INSTRUCTION, shouldContinue, stitch } from "@/lib/chat/continuation";
import { repairCall, repairNote, resolveToolName } from "./call-repair";
import { createLoopGuard, STUCK, type LoopGuard, type LoopGuardOptions } from "./loop-guard";
import type { PickedUp } from "./pick-up";
import { classifyReply, NUDGE } from "./replies";
import { SourceBook } from "./sources";
import type { AgentEvent, AgentToolResult, MessagePart, ToolPart } from "./types";

/**
 * The agent loop: stream → if the model asked for tools, run them, feed the
 * results back, stream again.
 *
 * This is chat's original tool loop generalised, not rewritten: the continuation
 * rules, the budget stop, the transcript trimming and the capability handling
 * are the same code, because they were the tested half of the two loops this
 * replaces. Chat's original loop tests now run against this function
 * (`loop-harness.test.ts`), so they are the regression harness for everything
 * here; `snapshots.ts` gives callers that want running totals their callbacks.
 *
 * What it adds:
 *  - **Ordered parts.** The turn is recorded as it happened — thinking, text,
 *    tool, text — instead of a final string with the rest thrown away.
 *  - **Parallel tools.** Consecutive calls the host marks concurrency-safe run
 *    together; results still go back in the order they were asked for.
 *  - **Steering.** Messages the user queued mid-run join at a round boundary.
 *  - **No half-written calls.** A call cut off by the output limit is answered
 *    with an error instead of being run on truncated arguments.
 *  - **Repair.** A call that is almost right is put right (`call-repair.ts`),
 *    and one that is not is answered with what was wrong.
 *  - **Recovery.** A request that fails can be made again, by the host's rules,
 *    without losing the rounds already done.
 *  - **Finishing.** A reply that is empty, or that only announces the next
 *    step, does not count as an answer; the model is asked to carry on.
 *  - **Loop detection.** Repeating a call that changes nothing is pointed out,
 *    then refused, then ends the run (`loop-guard.ts`).
 *
 * Knows nothing about React, the DOM, or fetch.
 */

/** Wire events as the chat SSE endpoint emits them. */
export type WireEvent =
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "image"; url: string; mime?: string }
  /** A call has been announced; its arguments are still streaming. */
  | { type: "tool_call_start"; id: string; index: number; name: string }
  | { type: "tool_call_delta"; id: string; argsDelta: string }
  | { type: "tool_call"; id: string; name: string; arguments?: string; extra_content?: unknown }
  /** The round's reasoning as signed blocks, to be sent back unchanged. */
  | { type: "reasoning_details"; details: unknown[] }
  /** Tools are travelling through the prompt on this route, not the native field. */
  | { type: "tool_protocol"; protocol: "text" }
  | { type: "usage"; promptTokens?: number; completionTokens?: number; imageTokens?: number }
  | { type: "error"; message: string; code?: string; retryAfterMs?: number }
  | { type: "meta"; provider?: string; model?: string }
  /** The model asked for is quiet or down, so this one has been asked as well. */
  | { type: "asking"; model: string; because: "slow" | "failed" | "again" }
  /** The route refused something and the request was retried without it. */
  | { type: "capability"; capability: "tools"; supported: false }
  | { type: "done"; finishReason?: string };

/** Minimal message shape the loop appends to. Mirrors the OpenAI wire format. */
export interface LoopMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: unknown;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
    /** A provider's signature for the call. Only the model that made it can read it. */
    extra_content?: unknown;
  }[];
  tool_call_id?: string;
  name?: string;
  /**
   * What the model thought before these tool calls. Several providers need it
   * back (DeepSeek refuses the next request without it), and models that plan
   * in it lose the plan otherwise. The router drops it where it is not wanted.
   */
  reasoning_content?: string;
  /** The same in signed form, for hosts that check it. Only valid for the model that wrote it. */
  reasoning_details?: unknown[];
}

/** Why a model request did not complete. */
export interface StreamFailure {
  message: string;
  /** The route's error code, when it sent one; "stalled" when it went quiet. */
  code?: string;
  /** The HTTP status, when the request itself was refused. */
  status?: number;
  /** Thrown by the network rather than reported by the route. */
  network?: boolean;
  /** How long the provider asked us to wait. */
  retryAfterMs?: number;
}

/**
 * What to do about a failed request. After `new_model`, signatures the old one
 * made are dropped. `write` asks once more without tools: a model that goes
 * quiet may be putting a whole file into a call, and not every provider passes
 * on a long one.
 */
export type Recovery = "retry" | "new_model" | "write" | "give_up";

export interface LoopCall {
  id: string;
  name: string;
  arguments: string;
  result?: string;
}

export interface AgentLoopDeps {
  /** One streaming round. `tools` is undefined when none are offered. */
  stream: (messages: LoopMessage[], tools?: ToolDef[]) => AsyncIterable<WireEvent>;
  /** Run a single tool. Should not throw except on abort. */
  runTool: (name: string, args: string, callId: string) => Promise<AgentToolResult>;
  /** Tools to offer. Empty disables the loop entirely. */
  toolDefs: ToolDef[];
  /** Cap on tool rounds. Required so a looping model can't burn the context window. */
  maxRounds?: number;
  /** Cap on resume requests after a `finish_reason: "length"`. 0 disables continuation. */
  maxContinuations?: number;
  /** Consulted before every round after the first. A non-null result ends the loop. */
  shouldStop?: () => { reason: string; message: string } | null;
  /** Shrink the loop's own transcript before each round. See `lib/chat/transcript-trim.ts`. */
  trimTranscript?: (convo: LoopMessage[], boundary: number) => LoopMessage[];
  /**
   * Whether a call may run alongside its neighbours.
   *
   * Absent means nothing is — the safe default, and exactly the old behaviour.
   * A tool is safe only if it neither writes shared state nor depends on a
   * sibling's write: reads and searches are; edits, shell commands and anything
   * that mutates the turn's own bookkeeping are not.
   */
  isConcurrencySafe?: (name: string, args: string) => boolean;
  /**
   * Calls that are bookkeeping rather than work — updating a checklist, asking
   * the user a question. A round made only of these does not count toward
   * `maxRounds`, or keeping the user informed would use up the turn. Bounded
   * separately by `MAX_FREE_ROUNDS`, so they can never run unchecked.
   */
  isFreeCall?: (name: string) => boolean;
  /**
   * Tools that rest. After a round made only of these, the next request does
   * not offer them. A small model that is unsure how to go on would otherwise
   * save the same checklist and read the same notes until its rounds are gone.
   */
  restsAfterUse?: (name: string) => boolean;
  /**
   * Set where what is asked for can be written without a tool, to what is said
   * to have it written. A model that only reaches for a tool that rests, or for
   * the same thing once more, is then given a request without any. Leave it
   * out where the work itself is done with tools.
   */
  answersInWords?: string;
  /**
   * With `answersInWords`: whether a reply ought to be the writing itself by
   * now, whatever it calls or announces. It is then taken back in the same way.
   */
  shouldWrite?: (reply: { content: string; calls: readonly LoopCall[] }) => boolean;
  /** Most calls to run at once within a safe batch. */
  maxParallel?: number;
  /**
   * Messages the user queued while the run was busy. Polled only once a round's
   * tool results are all in, never between a call and its result — a provider
   * rejects a transcript where something sits between the two.
   */
  drainSteering?: () => LoopMessage[];
  /** Checked between rounds and between tools. Aborting throws `AbortError`. */
  signal?: AbortSignal;
  /**
   * Where to record the turn's parts. Filled in place as the turn proceeds, so
   * the caller can render or save it while the run is still going — including
   * a run that never returns because it was aborted. Copy before storing.
   */
  parts?: MessagePart[];
  /** What an earlier attempt at this same turn had done, to go on from. See `pick-up.ts`. */
  pickedUp?: PickedUp | null;
  /** Where the sources of the turn get their numbers. Shared with the tools that hand them out. */
  sources?: SourceBook;
  /**
   * A request failed: wait, or switch model, and say so to make it again.
   * `attempt` counts failures in a row, from 1. The rounds already done are
   * kept, so a provider error at step 17 costs one request, not the task.
   * `begun`: there are such rounds, so there is something to lose by giving up.
   */
  recover?: (failure: StreamFailure, attempt: number, begun: boolean) => Promise<Recovery>;
  /**
   * How many times to ask the model to carry on when it ends its turn with an
   * empty reply, or by announcing a step it did not take. 0 (the default) takes
   * every reply as final.
   */
  maxNudges?: number;
  /**
   * The host's last word before a reply ends the turn. Text sends it back to
   * the model as a reason to continue; "write" takes it back, because it hands
   * over what is not there, and has the model write. At most
   * `MAX_FINISH_BLOCKS` times.
   */
  beforeFinish?: (reply: { content: string; toolCalls: readonly LoopCall[] }) => FinishWord | Promise<FinishWord>;
  /** Whether a finished call changed something, which clears the repeat record. */
  didChange?: (name: string, args: string, result: AgentToolResult) => boolean;
  /** Loop detection. On by default; `false` turns it off. */
  loopGuard?: LoopGuardOptions | false;
  /**
   * Summarise older rounds once the request passes `compactAtChars`. Given the
   * messages to replace; null leaves them as they are.
   */
  compact?: (messages: LoopMessage[]) => Promise<string | null>;
  /** A function when the model, and so its window, can change during the run. */
  compactAtChars?: number | (() => number);
  /**
   * Given what the run had done when it ends by throwing (the user stopped it,
   * the network went): the same messages `transcript` would have held, with
   * every call answered. Without it the next turn starts from nothing.
   */
  salvage?: (transcript: LoopMessage[]) => void;
}

export interface AgentLoopResult {
  /** The final answer, with any pre-tool preamble discarded. */
  content: string;
  reasoning: string;
  toolCalls: LoopCall[];
  sources: { title: string; url: string; snippet: string }[];
  errored: boolean;
  /** Rounds of tool execution actually performed. */
  rounds: number;
  /** True when the cap stopped the loop rather than the model finishing. */
  hitRoundCap: boolean;
  stoppedBy?: string;
  stopReason?: string;
  continuations: number;
  images: { url: string; mime?: string }[];
  truncated: boolean;
  stalled: boolean;
  /** The model ended the turn without saying or doing anything, more than once. */
  empty: boolean;
  toolsRejected: boolean;
  /** The whole turn, in order: thinking, text, tools, text. */
  parts: MessagePart[];
  /**
   * Everything the loop appended to the conversation — assistant tool-call
   * turns, tool results, steering — in wire shape. The final answer is not in
   * here; it is `content`.
   */
  transcript: LoopMessage[];
}

export const DEFAULT_MAX_TOOL_ROUNDS = 4;

/**
 * Said to the model on a round where it has tools in its history but is not
 * being offered any.
 *
 * Without it the model does not know the tools are gone. Seen live: on its
 * final round a model kept "calling" them, writing tool-call markup into what
 * became the user-facing answer. Sent with the request only — never stored, so
 * it cannot leak into the next turn's history.
 */
export const NO_MORE_TOOLS_NOTE =
  "You have no more tool calls available for this turn. Do not attempt another tool call. " +
  "Answer the user now, using what the tools have already returned, and say plainly if that is not enough.";

/** What a host may answer to `beforeFinish`: nothing, a reason to go on, or that the writing itself is missing. */
export type FinishWord = string | { write: true } | null;

/** Said with a request that offers no tool, so that the model answers. The person never sees it. */
export const WRITE_NOW =
  "You have what you need, and this step needs no tool. Write what was asked for now, in full, in your reply, without announcing it first. " +
  "If something could not be found or done, say so plainly.";

/** Replies in a row that only reached for what they had already. After these the turn ends. */
export const MAX_FALSE_STARTS = 3;

/** A reply with a file or a listing in it did some work, whatever it called besides. */
const HAS_WORK = /^\s*(?:```|~~~)/m;

/** What a call cut off by the output limit is answered with, instead of being run. */
export const TRUNCATED_CALL_NOTE =
  "This tool call was cut off before its arguments were complete, so it was not run. " +
  "Call the tool again with complete arguments. If the content is long, split it into smaller calls.";

/** How often `beforeFinish` may send the model back to work in one run. */
export const MAX_FINISH_BLOCKS = 3;

/** Rounds left as they are when older ones are summarised. */
export const COMPACT_KEEP_ROUNDS = 4;

/** What follows a summary of earlier rounds, so the conversation still alternates. */
export const COMPACT_CONTINUE =
  "The steps above were summarised to save space. Files you read then may need to be read again before you edit them. Carry on with the task from there.";

/** Whole-request size, for the context meter. Counts what the wire will carry. */
function charsOfConvo(convo: LoopMessage[]): number {
  let n = 0;
  for (const m of convo) {
    n += typeof m.content === "string" ? m.content.length : charsOfUnknown(m.content);
    n += m.reasoning_content?.length ?? 0;
    for (const c of m.tool_calls ?? []) n += c.function.name.length + c.function.arguments.length;
  }
  return n;
}

/** What a picture takes of a model's room, whatever the size of its file. */
const PICTURE_CHARS = 4_000;

function charsOfUnknown(v: unknown): number {
  if (v == null) return 0;
  // By its bytes, one photo looked like a conversation that has to be shortened at once.
  if (Array.isArray(v)) return v.reduce<number>((n, p: { type?: string; text?: string }) => n + (p?.type === "image_url" ? PICTURE_CHARS : (p?.text?.length ?? charsOfUnknown(p))), 0);
  try {
    return JSON.stringify(v).length;
  } catch {
    return 0;
  }
}

function isJsonObject(s: string): boolean {
  if (!s.trim()) return true;
  try {
    const v = JSON.parse(s);
    return !!v && typeof v === "object";
  } catch {
    return false;
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

/** A thrown error, in the terms `recover` decides on. */
export function describeFailure(e: unknown): StreamFailure {
  const err = e as { message?: string; code?: unknown; status?: unknown; retryAfterMs?: unknown };
  return {
    message: err?.message || "The request failed.",
    ...(typeof err?.code === "string" ? { code: err.code } : {}),
    ...(typeof err?.status === "number" ? { status: err.status } : {}),
    ...(typeof err?.retryAfterMs === "number" ? { retryAfterMs: err.retryAfterMs } : {}),
    ...(e instanceof TypeError ? { network: true } : {}),
  };
}

/** A message without what only the model that wrote it can read. */
function withoutSignatures(m: LoopMessage): LoopMessage {
  if (!m.reasoning_details && !m.tool_calls?.some((c) => c.extra_content !== undefined)) return m;
  const { reasoning_details: _signed, ...rest } = m;
  return { ...rest, ...(m.tool_calls ? { tool_calls: m.tool_calls.map(({ extra_content: _x, ...c }) => c) } : {}) };
}

/** The request was longer than the model can read. */
export function isOverflow(f: StreamFailure): boolean {
  return /context.{0,24}(length|window|limit|size)|too many (input )?tokens|(prompt|input|request).{0,24}too (long|large)|maximum.{0,16}tokens|reduce the length/i.test(f.message);
}

/** Where the last `keep` rounds begin: at an assistant message that called tools. */
function keepFrom(convo: LoopMessage[], boundary: number, keep: number): number {
  let seen = 0;
  for (let i = convo.length - 1; i >= boundary; i--) {
    if (convo[i].role === "assistant" && convo[i].tool_calls?.length && ++seen === keep) return i;
  }
  return boundary;
}

/** Run `jobs` at most `limit` at a time. Rejections propagate — an abort must stop the batch. */
async function runBounded<T>(jobs: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, jobs.length)) }, worker));
  return results;
}

/** Ceiling on bookkeeping-only rounds in one turn. See `isFreeCall`. */
export const MAX_FREE_ROUNDS = 8;

export async function runAgentLoop(
  initialMessages: LoopMessage[],
  deps: AgentLoopDeps,
  emit: (ev: AgentEvent) => void = () => {},
): Promise<AgentLoopResult> {
  const live: { record?: () => LoopMessage[] } = {};
  try {
    return await run(initialMessages, deps, emit, live);
  } catch (e) {
    const done = live.record?.();
    if (done?.length) deps.salvage?.(done);
    throw e;
  }
}

async function run(
  initialMessages: LoopMessage[],
  deps: AgentLoopDeps,
  emit: (ev: AgentEvent) => void,
  live: { record?: () => LoopMessage[] },
): Promise<AgentLoopResult> {
  const maxRounds = deps.maxRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
  const maxContinuations = deps.maxContinuations ?? MAX_CONTINUATIONS;
  const convo: LoopMessage[] = [...initialMessages];
  /**
   * Where the caller's messages end and the loop's own begin. Everything below
   * belongs to the caller and is never trimmed.
   */
  const boundary = convo.length;
  const before = deps.pickedUp;
  if (before) convo.push(...before.messages);

  let content = before?.cut ?? "";
  let reasoning = "";
  let errored = false;
  let rounds = 0;
  let hitRoundCap = false;
  let stoppedBy: string | undefined;
  let stopReason: string | undefined;
  let continuations = 0;
  let truncated = false;
  let stalled = false;
  let toolsRejected = false;
  let textProtocol = false;
  let empty = false;
  let nudgesLeft = deps.maxNudges ?? 0;
  let finishBlocks = 0;
  /** Model requests that failed since the last one that worked. */
  let failures = 0;
  /** Said to the model with the next request only. */
  let aside: string | null = null;
  const guard: LoopGuard | null = deps.loopGuard === false ? null : createLoopGuard(deps.loopGuard);
  /** Some hosts restart their ids every request; results are matched and shown by id. */
  const toolCalls: LoopCall[] = [...(before?.calls ?? [])];
  const usedIds = new Set<string>(toolCalls.map((c) => c.id));
  const book = deps.sources ?? new SourceBook();
  let sourcesTold = book.list.length;
  const images: { url: string; mime?: string }[] = [];
  const parts: MessagePart[] = deps.parts ?? [];
  if (before) parts.push(...before.parts);

  live.record = () => {
    const made = convo.slice(boundary);
    const answered = new Set(made.map((m) => m.tool_call_id));
    for (const c of made[made.length - 1]?.tool_calls ?? []) {
      if (answered.has(c.id)) continue;
      made.push({ role: "tool", tool_call_id: c.id, content: toolCalls.find((t) => t.id === c.id)?.result ?? "Stopped before it finished." });
    }
    if (content.trim()) made.push({ role: "assistant", content });
    return made;
  };

  const offersTools = deps.toolDefs.length > 0;

  /** Rounds that did real work, and so count toward `maxRounds`. */
  let chargedRounds = 0;
  let freeRounds = 0;
  /** The last round was made only of tools that rest. */
  let resting = false;
  /** The next request offers no tool, so that the model has to write. */
  let justWrite = false;
  let falseStarts = 0;

  for (let round = 0; ; round++) {
    throwIfAborted(deps.signal);
    // A budget stop is checked here rather than after the round, so the run ends
    // before spending on a request whose result it would refuse to act on.
    const stop = round > 0 ? deps.shouldStop?.() : null;
    if (stop) {
      stoppedBy = stop.message;
      stopReason = stop.reason;
    }
    // Withhold tools on the final permitted round: otherwise the model can end
    // the turn having asked for a call we then refuse to run, leaving the user
    // with a request and no answer. A budget stop withholds them for the same
    // reason — the model gets one last round to answer with what it has.
    const offerThisRound =
      offersTools &&
      chargedRounds < maxRounds &&
      freeRounds < MAX_FREE_ROUNDS &&
      !stoppedBy &&
      !toolsRejected;
    const awake: ToolDef[] = resting ? deps.toolDefs.filter((d) => !deps.restsAfterUse!(d.function.name)) : deps.toolDefs;
    const offered: ToolDef[] | undefined = justWrite ? undefined : awake.length ? awake : deps.toolDefs;
    justWrite = false;
    const roundCalls: LoopCall[] = [];
    /** Calls announced but not yet complete, by id. */
    const pending = new Map<string, ToolPart>();
    /** The provider's id → the one used here. */
    const ids = new Map<string, string>();
    const idFor = (given: string): string => {
      const known = given ? ids.get(given) : undefined;
      if (known) return known;
      // The router generates an id when a provider sends none, but an older
      // deployment may not: two blank ids would make the second result
      // overwrite the first when they are sent back.
      const id = given && !usedIds.has(given) ? given : `call_${usedIds.size + 1}_${Date.now().toString(36)}`;
      usedIds.add(id);
      if (given) ids.set(given, id);
      return id;
    };
    const drop = (part: MessagePart) => {
      const at = parts.indexOf(part);
      if (at >= 0) parts.splice(at, 1);
    };
    truncated = false;

    // Text for this round, split into what earlier resume attempts already
    // produced and what the current stream is producing, so the seam between
    // them can be de-duplicated by `stitch`. The first round may go on from a
    // text that was cut off.
    let committed = round === 0 ? (before?.cut ?? "") : "";
    let segment = "";
    let resumes = committed ? 1 : 0;
    const merged = () => (resumes > 0 ? stitch(committed, segment) : committed + segment);

    // This round's own parts. Created on first use so an empty round leaves
    // nothing behind, and so thinking lands before the text it preceded.
    let thinkingPart: Extract<MessagePart, { type: "thinking" }> | null = null;
    let thinkingStarted = 0;
    let textPart = committed ? (parts.findLast((p) => p.type === "text") ?? null) : null;
    /** This round's own thinking, sent back with the calls it led to. */
    let roundReasoning = "";
    let roundDetails: unknown[] = [];
    /** Provider signatures, by call id. */
    const signatures = new Map<string, unknown>();
    const imagesBefore = images.length;
    const closeThinking = () => {
      if (thinkingPart && thinkingStarted && thinkingPart.ms === undefined) {
        thinkingPart.ms = Date.now() - thinkingStarted;
      }
    };

    // Shrink what the loop has accumulated, in place: trimming a copy would
    // leave the real transcript growing underneath and the saving would never
    // compound.
    if (deps.trimTranscript) {
      const next = deps.trimTranscript(convo, boundary);
      if (next !== convo) {
        convo.length = 0;
        convo.push(...next);
        guard?.trimmed();
      }
    }
    /** Replace the older rounds with a summary. False when there was nothing to replace. */
    const shorten = async (keepRounds: number): Promise<boolean> => {
      const cut = deps.compact ? keepFrom(convo, boundary, keepRounds) : boundary;
      if (cut <= boundary + 2) return false;
      const before = charsOfConvo(convo);
      const summary = await deps.compact!(convo.slice(boundary, cut));
      throwIfAborted(deps.signal);
      if (!summary?.trim()) return false;
      convo.splice(
        boundary,
        cut - boundary,
        { role: "assistant", content: summary.trim() },
        { role: "user", content: COMPACT_CONTINUE },
      );
      guard?.trimmed();
      emit({ type: "compacted", before, after: charsOfConvo(convo) });
      return true;
    };
    const limit = typeof deps.compactAtChars === "function" ? deps.compactAtChars() : deps.compactAtChars;
    if (limit && charsOfConvo(convo) > limit) await shorten(COMPACT_KEEP_ROUNDS);
    emit({ type: "context", chars: charsOfConvo(convo) });

    // The resume request carries the partial answer back as context, so it
    // cannot be appended to `convo` — that would make it part of the permanent
    // history the next tool round builds on.
    const say = aside;
    aside = null;
    const request = (): LoopMessage[] =>
      offersTools && !offerThisRound && round > 0 && !toolsRejected
        ? [...convo, { role: "user", content: NO_MORE_TOOLS_NOTE }]
        : say
          ? [...convo, { role: "user", content: say }]
          : convo;
    let roundBase = request();
    /** The request, and what stands of the reply when it is to be finished. */
    const withReply = (): LoopMessage[] =>
      committed ? [...roundBase, { role: "assistant", content: committed }, { role: "user", content: RESUME_INSTRUCTION }] : roundBase;
    let streamMessages = withReply();
    let overflowed = false;
    let finishReason: string | undefined;

    /** Undo what a failed request streamed, so it can be made again. */
    const rewind = () => {
      segment = "";
      content = committed;
      if (textPart) {
        if (committed) textPart.text = committed;
        else {
          drop(textPart);
          textPart = null;
        }
      }
      if (thinkingPart) drop(thinkingPart);
      thinkingPart = null;
      thinkingStarted = 0;
      reasoning = reasoning.slice(0, reasoning.length - roundReasoning.length);
      roundReasoning = "";
      roundDetails = [];
      const calls = [...pending.keys()];
      for (const part of pending.values()) drop(part);
      pending.clear();
      ids.clear();
      toolCalls.splice(toolCalls.length - roundCalls.length, roundCalls.length);
      roundCalls.length = 0;
      emit({ type: "text_rewind", content: committed, thinking: reasoning, calls });
    };
    /** Take the whole reply back, and have the model write instead. */
    const writeInstead = () => {
      rewind();
      aside = deps.answersInWords ?? WRITE_NOW;
      justWrite = true;
    };
    let askInWords = false;

    for (;;) {
      finishReason = undefined;
      let failure: StreamFailure | null = null;
      let thrown: unknown;
      emit({ type: "round_start", round, resume: resumes });

      try {
        for await (const ev of deps.stream(streamMessages, offerThisRound ? offered : undefined)) {
          switch (ev.type) {
            case "delta":
              closeThinking();
              segment += ev.text;
              content = merged();
              if (!textPart) {
                textPart = { type: "text", text: "" };
                parts.push(textPart);
              }
              textPart.text = content;
              emit({ type: "text", delta: ev.text, content });
              break;
            case "reasoning":
              reasoning += ev.text;
              roundReasoning += ev.text;
              if (!thinkingPart) {
                thinkingPart = { type: "thinking", text: "" };
                thinkingStarted = Date.now();
                parts.push(thinkingPart);
              }
              thinkingPart.text += ev.text;
              emit({ type: "thinking", delta: ev.text });
              break;
            case "tool_call_start": {
              closeThinking();
              const id = idFor(ev.id);
              const part: ToolPart = { type: "tool", id, name: ev.name, arguments: "", status: "writing" };
              pending.set(id, part);
              parts.push(part);
              emit({ type: "tool_writing", id, name: ev.name, args: "" });
              break;
            }
            case "tool_call_delta": {
              const part = pending.get(ids.get(ev.id) ?? ev.id);
              if (part) {
                part.arguments += ev.argsDelta;
                emit({ type: "tool_writing", id: part.id, name: part.name, args: part.arguments });
              }
              break;
            }
            case "reasoning_details":
              roundDetails = ev.details;
              break;
            case "tool_protocol":
              if (!textProtocol) {
                textProtocol = true;
                emit({ type: "tool_protocol", protocol: "text" });
              }
              break;
            case "meta":
              emit({ type: "meta", provider: ev.provider, model: ev.model });
              break;
            case "asking":
              emit({ type: "asking", model: ev.model, because: ev.because });
              break;
            case "tool_call": {
              closeThinking();
              const call: LoopCall = {
                id: idFor(ev.id),
                name: ev.name,
                arguments: ev.arguments ?? "",
              };
              if (ev.extra_content !== undefined) signatures.set(call.id, ev.extra_content);
              roundCalls.push(call);
              toolCalls.push(call);
              // Adopt the part that was announced, or make one for a provider
              // that never streamed the call.
              let part = pending.get(call.id);
              if (!part) {
                part = { type: "tool", id: call.id, name: call.name, arguments: "", status: "writing" };
                parts.push(part);
              }
              part.name = call.name;
              part.arguments = call.arguments;
              pending.set(call.id, part);
              emit({ type: "tool_call", id: call.id, name: call.name, arguments: call.arguments });
              break;
            }
            case "image": {
              // Re-validated on the client, not only in the router that emitted
              // it: the URL ends up in an `<img src>` and a download `<a href>`,
              // and a `javascript:` href executes.
              const safe = normalizeImageUrl(ev.url, ev.mime);
              if (!safe) break;
              if (!images.some((i) => i.url === safe.url)) {
                const img = { url: safe.url, mime: safe.mime || ev.mime };
                images.push(img);
                parts.push({ type: "image", ...img });
                emit({ type: "image", ...img });
              }
              break;
            }
            case "usage":
              emit({
                type: "usage",
                promptTokens: ev.promptTokens,
                completionTokens: ev.completionTokens,
                imageTokens: ev.imageTokens,
              });
              break;
            case "capability":
              // Latched, so a resumed or subsequent round does not re-send the
              // tools this route has already refused.
              if (ev.capability === "tools" && !toolsRejected) {
                toolsRejected = true;
                emit({ type: "capability", capability: "tools", supported: false });
              }
              break;
            case "error":
              failure = { message: ev.message, code: ev.code, ...(ev.retryAfterMs ? { retryAfterMs: ev.retryAfterMs } : {}) };
              break;
            case "done":
              finishReason = ev.finishReason;
              break;
            default:
              break;
          }
        }
      } catch (e) {
        if (deps.signal?.aborted || (e as Error)?.name === "AbortError") throw e;
        thrown = e;
        failure = describeFailure(e);
      }
      // Stopped as the last words arrived: stopped all the same.
      throwIfAborted(deps.signal);

      content = merged();
      closeThinking();

      // A provider that went quiet after sending whole calls has said enough to
      // carry on. One that stopped partway through plain text can be asked for
      // the rest. Anything else it had started has to be redone.
      if (!failure && finishReason === "stalled" && deps.recover) {
        if (roundCalls.length > 0 && pending.size === roundCalls.length && roundCalls.every((c) => isJsonObject(c.arguments))) {
          finishReason = "tool_calls";
        } else if (merged().trim() && pending.size === 0 && resumes < maxContinuations) {
          finishReason = "length";
        } else {
          failure = { message: "The model stopped responding.", code: "stalled" };
        }
      }

      // Too long for the model: asking again would fail the same way, so make
      // it shorter first. Once; if that is not enough it is a failure like any.
      if (failure && !overflowed && isOverflow(failure)) {
        overflowed = true;
        if (await shorten(1)) {
          rewind();
          roundBase = request();
          streamMessages = withReply();
          continue;
        }
      }

      if (failure) {
        failures++;
        const next = deps.recover ? await deps.recover(failure, failures, rounds > 0) : "give_up";
        if (next !== "give_up") {
          throwIfAborted(deps.signal);
          if (next === "write" && offered && resumes === 0) {
            writeInstead();
            askInWords = true;
            break;
          }
          if (next === "new_model") {
            convo.forEach((m, i) => (convo[i] = withoutSignatures(m)));
            // A resumed answer is being finished by someone else now; the
            // partial text still leads, only the request is rebuilt.
            streamMessages = streamMessages.map(withoutSignatures);
          }
          rewind();
          continue;
        }
        if (thrown) throw thrown;
        if (failure.code !== "stalled") {
          errored = true;
          emit({ type: "error", message: failure.message, code: failure.code });
        }
      } else {
        failures = 0;
      }

      // The provider went quiet past the idle timeout. Not resumable here, but
      // it must not pass for a finished answer.
      if (finishReason === "stalled") stalled = true;

      // A truncated tool call is unusable, so resuming is only meaningful for a
      // plain answer.
      if (errored || roundCalls.length > 0) break;
      if (finishReason !== "length") break;
      if (!shouldContinue(finishReason, resumes, maxContinuations)) {
        truncated = true;
        break;
      }

      committed = merged();
      segment = "";
      resumes++;
      continuations++;
      emit({ type: "continue", attempt: resumes, max: maxContinuations });
      streamMessages = withReply();
    }

    if (askInWords) continue;
    emit({ type: "model_done", round, finishReason });

    // A call that was announced but never completed was never a call.
    for (const [id, part] of pending) {
      if (part.status === "writing" && !roundCalls.some((c) => c.id === id)) drop(part);
    }

    if (errored) break;

    if (roundCalls.length === 0) {
      const mayContinue = !stoppedBy && !truncated && !stalled;
      const kind = classifyReply({ content, reasoning: roundReasoning, images: images.length - imagesBefore });
      const silent = kind === "empty" || kind === "reasoning_only";
      /** Keep the reply in the record and send the model back to work. */
      const sendBack = (note: string) => {
        convo.push({ role: "assistant", content }, { role: "user", content: note });
        content = "";
        emit({ type: "text_reset" });
      };

      if (mayContinue && nudgesLeft > 0 && (silent || (kind === "announced" && offerThisRound))) {
        nudgesLeft--;
        emit({ type: "nudge", kind });
        // It was to write and has not, or says that it will: the writing is what
        // is missing. An empty reply is not worth keeping, and an empty
        // assistant message is refused by some providers, so the reminder goes
        // with one request.
        if (deps.answersInWords && resumes === 0 && (!offered || deps.shouldWrite?.({ content, calls: [] }))) writeInstead();
        else if (silent) aside = NUDGE[kind];
        else sendBack(NUDGE[kind as "announced"]);
        continue;
      }
      if (silent) empty = true;
      // It was stopped for going round in circles, and then did it after all.
      if (stoppedBy === STUCK && HAS_WORK.test(content)) stoppedBy = stopReason = undefined;

      if (mayContinue && offerThisRound && !silent && finishBlocks < MAX_FINISH_BLOCKS) {
        const reason = await deps.beforeFinish?.({ content, toolCalls });
        if (reason) {
          finishBlocks++;
          emit({ type: "nudge", kind: "unfinished" });
          if (typeof reason === "string") sendBack(reason);
          else if (resumes > 0) sendBack(deps.answersInWords ?? WRITE_NOW);
          else writeInstead();
          continue;
        }
      }
      break;
    }

    if (!offerThisRound) {
      // The model asked for a tool on a round where none were offered. Nothing
      // sane to do but stop; running it would exceed the cap we just enforced.
      hitRoundCap = true;
      for (const c of roundCalls) {
        const part = pending.get(c.id);
        if (part) drop(part);
      }
      break;
    }

    // The output limit cut the reply off mid-call. The last call's arguments
    // are half a JSON object; earlier ones in the same reply are complete.
    const cutOff = finishReason === "length";
    /** Calls that will not run, with the answer the model gets instead. */
    const refused = new Map<string, string>();
    const corrections = new Map<string, string>();
    const offeredNames = deps.toolDefs.map((d) => d.function.name);
    for (const c of roundCalls) {
      if (cutOff && !isJsonObject(c.arguments)) refused.set(c.id, TRUNCATED_CALL_NOTE);
      const target = resolveToolName(c.name, offeredNames) ?? c.name;
      const fixed = repairCall(c.name, c.arguments, deps.toolDefs, {
        readOnly: !cutOff && !!deps.isConcurrencySafe?.(target, "{}"),
      });
      if (fixed.error && !refused.has(c.id)) refused.set(c.id, fixed.error);
      if (fixed.notes.length) corrections.set(c.id, repairNote(fixed.notes));
      // Written back even when the call will not run: a provider that checks
      // the transcript refuses the whole request over one malformed argument.
      c.name = fixed.name;
      c.arguments = fixed.arguments;
      const part = pending.get(c.id);
      if (part) {
        part.name = c.name;
        part.arguments = c.arguments;
      }
    }

    // Unsure how to go on, a small model asks for its checklist, its notes or
    // the same page once more, until its rounds are gone. Such a reply is a
    // false start: it is taken back, and the next request leaves it nothing to
    // reach for.
    const given = new Set((offered ?? []).map((d) => d.function.name));
    const leadsNowhere = (c: LoopCall) => (!!deps.restsAfterUse?.(c.name) && !given.has(c.name)) || !!guard?.repeats(c);
    if (
      deps.answersInWords &&
      resumes === 0 &&
      !HAS_WORK.test(content) &&
      (roundCalls.every(leadsNowhere) || deps.shouldWrite?.({ content, calls: roundCalls }))
    ) {
      if (++falseStarts >= MAX_FALSE_STARTS) {
        stoppedBy = STUCK;
        stopReason = "loop";
      }
      writeInstead();
      emit({ type: "nudge", kind: "stuck" });
      continue;
    }
    falseStarts = 0;

    // Echo the model's own request before the results, or providers reject the
    // tool messages as unsolicited.
    convo.push({
      role: "assistant",
      content: content || null,
      tool_calls: roundCalls.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.arguments || "{}" },
        ...(signatures.has(c.id) ? { extra_content: signatures.get(c.id) } : {}),
      })),
      ...(roundReasoning ? { reasoning_content: roundReasoning } : {}),
      ...(roundDetails.length ? { reasoning_details: roundDetails } : {}),
    });

    const runOne = async (call: LoopCall): Promise<AgentToolResult> => {
      throwIfAborted(deps.signal);
      const part = pending.get(call.id);
      const why = refused.get(call.id) ?? guard?.before(call);
      if (why) {
        const note = refused.has(call.id) ? guard?.after(call, { content: why, isError: true }, false) : null;
        const result: AgentToolResult = { content: note ? `${why}\n\n${note}` : why, isError: true };
        call.result = result.content;
        if (part) {
          part.status = "error";
          part.result = result.content;
        }
        emit({ type: "tool_result", id: call.id, name: call.name, result, ms: 0 });
        return result;
      }
      if (part) part.status = "running";
      emit({ type: "tool_start", id: call.id, name: call.name, arguments: call.arguments });
      const started = Date.now();
      const ran = await deps.runTool(call.name, call.arguments ?? "", call.id);
      const ms = Date.now() - started;
      const note = guard?.after(call, ran, deps.didChange?.(call.name, call.arguments, ran) ?? false);
      const extra = (corrections.get(call.id) ?? "") + (note ? `\n\n${note}` : "");
      const result = extra ? { ...ran, content: ran.content + extra } : ran;
      call.result = result.content;
      if (part) {
        part.status = result.isError ? "error" : "done";
        part.result = result.content;
        part.ms = ms;
        if (result.display) part.display = result.display;
        if (result.card && !result.isError) part.card = result.card;
      }
      emit({ type: "tool_result", id: call.id, name: call.name, result, ms });
      return result;
    };

    // Group consecutive concurrency-safe calls; everything else runs alone, in
    // the order the model asked for it.
    const safe = (c: LoopCall) => !!deps.isConcurrencySafe?.(c.name, c.arguments);
    const results: AgentToolResult[] = [];
    for (let i = 0; i < roundCalls.length; ) {
      if (!safe(roundCalls[i])) {
        results.push(await runOne(roundCalls[i]));
        i++;
        continue;
      }
      let j = i;
      while (j < roundCalls.length && safe(roundCalls[j])) j++;
      const batch = roundCalls.slice(i, j);
      results.push(...(await runBounded(batch.map((c) => () => runOne(c)), deps.maxParallel ?? 4)));
      i = j;
    }

    // Results go back in call order whatever order they finished in.
    roundCalls.forEach((call, i) => {
      const result = results[i];
      for (const s of result.sources ?? []) book.number(s);
      if (book.list.length > sourcesTold) {
        sourcesTold = book.list.length;
        emit({ type: "sources", sources: [...book.list] });
      }
      convo.push({ role: "tool", tool_call_id: call.id, content: result.note ? `${result.content}\n\n${result.note}` : result.content });
    });

    const pictures = results.flatMap((r) => r.images ?? []);
    if (pictures.length) {
      convo.push({ role: "user", content: [{ type: "text", text: `[${pictures.map((p) => p.label).join(", ")}]` }, ...pictures.map((p) => ({ type: "image_url", image_url: { url: p.url } }))] });
    }

    rounds++;
    if (deps.isFreeCall && roundCalls.every((c) => deps.isFreeCall!(c.name))) freeRounds++;
    else chargedRounds++;
    resting = !!deps.restsAfterUse && !HAS_WORK.test(content) && roundCalls.every((c) => deps.restsAfterUse!(c.name));
    emit({ type: "round_end", round, calls: roundCalls.map((c) => ({ ...c })) });

    const stuck = guard?.verdict();
    if (stuck && !stoppedBy) {
      stoppedBy = stuck;
      stopReason = "loop";
    }

    // Only now, with every result in place, may anything else join.
    const steering = deps.drainSteering?.() ?? [];
    if (steering.length) {
      convo.push(...steering);
      emit({ type: "steering", messages: steering.length });
    }

    // Text emitted before a tool call is preamble ("let me look that up"). It
    // stays in `parts`, where the turn is shown as it happened, but the final
    // answer starts over.
    content = "";
    emit({ type: "text_reset" });
  }

  return {
    content,
    reasoning,
    toolCalls,
    sources: [...book.list],
    errored,
    rounds,
    hitRoundCap,
    stoppedBy,
    stopReason,
    continuations,
    truncated,
    stalled,
    empty,
    toolsRejected,
    images,
    parts: parts.filter((p) => p.type !== "text" || p.text.length > 0),
    transcript: convo.slice(boundary),
  };
}
