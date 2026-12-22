import type { ToolDef } from "@/lib/router";
import { normalizeImageUrl } from "@/lib/router/images";
import { MAX_CONTINUATIONS, RESUME_INSTRUCTION, shouldContinue, stitch } from "@/lib/chat/continuation";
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
  | { type: "tool_call"; id: string; name: string; arguments?: string }
  /** Tools are travelling through the prompt on this route, not the native field. */
  | { type: "tool_protocol"; protocol: "text" }
  | { type: "usage"; promptTokens?: number; completionTokens?: number; imageTokens?: number }
  | { type: "error"; message: string; code?: string }
  | { type: "meta"; provider?: string; model?: string }
  /** The route refused something and the request was retried without it. */
  | { type: "capability"; capability: "tools"; supported: false }
  | { type: "done"; finishReason?: string };

/** Minimal message shape the loop appends to. Mirrors the OpenAI wire format. */
export interface LoopMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: unknown;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  name?: string;
}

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

/** What a call cut off by the output limit is answered with, instead of being run. */
export const TRUNCATED_CALL_NOTE =
  "This tool call was cut off before its arguments were complete, so it was not run. " +
  "Call the tool again with complete arguments. If the content is long, split it into smaller calls.";

/** Whole-request size, for the context meter. Counts what the wire will carry. */
function charsOfConvo(convo: LoopMessage[]): number {
  let n = 0;
  for (const m of convo) {
    n += typeof m.content === "string" ? m.content.length : charsOfUnknown(m.content);
    for (const c of m.tool_calls ?? []) n += c.function.name.length + c.function.arguments.length;
  }
  return n;
}

function charsOfUnknown(v: unknown): number {
  if (v == null) return 0;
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
  const maxRounds = deps.maxRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
  const maxContinuations = deps.maxContinuations ?? MAX_CONTINUATIONS;
  const convo: LoopMessage[] = [...initialMessages];
  /**
   * Where the caller's messages end and the loop's own begin. Everything below
   * belongs to the caller and is never trimmed.
   */
  const boundary = convo.length;

  let content = "";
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
  const toolCalls: LoopCall[] = [];
  const sources: { title: string; url: string; snippet: string }[] = [];
  const images: { url: string; mime?: string }[] = [];
  const parts: MessagePart[] = deps.parts ?? [];

  const offersTools = deps.toolDefs.length > 0;

  /** Rounds that did real work, and so count toward `maxRounds`. */
  let chargedRounds = 0;
  let freeRounds = 0;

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
    const roundCalls: LoopCall[] = [];
    /** Calls announced but not yet complete, by id. */
    const pending = new Map<string, ToolPart>();
    truncated = false;

    // Text for this round, split into what earlier resume attempts already
    // produced and what the current stream is producing, so the seam between
    // them can be de-duplicated by `stitch`.
    let committed = "";
    let segment = "";
    let resumes = 0;
    const merged = () => (resumes > 0 ? stitch(committed, segment) : committed + segment);

    // This round's own parts. Created on first use so an empty round leaves
    // nothing behind, and so thinking lands before the text it preceded.
    let thinkingPart: Extract<MessagePart, { type: "thinking" }> | null = null;
    let thinkingStarted = 0;
    let textPart: Extract<MessagePart, { type: "text" }> | null = null;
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
      }
    }
    emit({ type: "context", chars: charsOfConvo(convo) });

    // The resume request carries the partial answer back as context, so it
    // cannot be appended to `convo` — that would make it part of the permanent
    // history the next tool round builds on.
    let streamMessages: LoopMessage[] =
      offersTools && !offerThisRound && round > 0 && !toolsRejected
        ? [...convo, { role: "user", content: NO_MORE_TOOLS_NOTE }]
        : convo;
    const roundBase = streamMessages;
    let finishReason: string | undefined;

    for (;;) {
      finishReason = undefined;
      emit({ type: "round_start", round, resume: resumes });

      for await (const ev of deps.stream(streamMessages, offerThisRound ? deps.toolDefs : undefined)) {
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
            const part: ToolPart = { type: "tool", id: ev.id, name: ev.name, arguments: "", status: "writing" };
            pending.set(ev.id, part);
            parts.push(part);
            emit({ type: "tool_writing", id: ev.id, name: ev.name, args: "" });
            break;
          }
          case "tool_call_delta": {
            const part = pending.get(ev.id);
            if (part) {
              part.arguments += ev.argsDelta;
              emit({ type: "tool_writing", id: part.id, name: part.name, args: part.arguments });
            }
            break;
          }
          case "tool_protocol":
            if (!textProtocol) {
              textProtocol = true;
              emit({ type: "tool_protocol", protocol: "text" });
            }
            break;
          case "meta":
            emit({ type: "meta", provider: ev.provider, model: ev.model });
            break;
          case "tool_call": {
            closeThinking();
            const call: LoopCall = {
              // The router generates an id when a provider sends none, but an
              // older deployment may not: two blank ids would make the second
              // result overwrite the first when they are sent back.
              id: ev.id || `call_${toolCalls.length + 1}_${Date.now().toString(36)}`,
              name: ev.name,
              arguments: ev.arguments ?? "",
            };
            roundCalls.push(call);
            toolCalls.push(call);
            // Adopt the part that was announced, or make one for a provider
            // that never streamed the call.
            let part = pending.get(ev.id);
            if (!part) {
              part = { type: "tool", id: call.id, name: call.name, arguments: "", status: "writing" };
              parts.push(part);
            }
            part.id = call.id;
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
            errored = true;
            emit({ type: "error", message: ev.message, code: ev.code });
            break;
          case "done":
            finishReason = ev.finishReason;
            break;
          default:
            break;
        }
      }

      content = merged();
      closeThinking();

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
      streamMessages = [
        ...roundBase,
        { role: "assistant", content: committed },
        { role: "user", content: RESUME_INSTRUCTION },
      ];
    }

    emit({ type: "model_done", round, finishReason });

    // A call that was announced but never completed was never a call.
    for (const [id, part] of pending) {
      if (part.status === "writing" && !roundCalls.some((c) => c.id === id)) {
        const at = parts.indexOf(part);
        if (at >= 0) parts.splice(at, 1);
      }
    }

    if (errored || roundCalls.length === 0) break;

    if (!offerThisRound) {
      // The model asked for a tool on a round where none were offered. Nothing
      // sane to do but stop; running it would exceed the cap we just enforced.
      hitRoundCap = true;
      for (const c of roundCalls) {
        const part = pending.get(c.id);
        const at = part ? parts.indexOf(part) : -1;
        if (at >= 0) parts.splice(at, 1);
      }
      break;
    }

    // Echo the model's own request before the results, or providers reject the
    // tool messages as unsolicited.
    convo.push({
      role: "assistant",
      content: content || null,
      tool_calls: roundCalls.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.arguments ?? "" },
      })),
    });

    // The output limit cut the reply off mid-call. The last call's arguments
    // are half a JSON object; earlier ones in the same reply are complete.
    const cutOff = finishReason === "length";

    const runOne = async (call: LoopCall): Promise<AgentToolResult> => {
      throwIfAborted(deps.signal);
      const part = pending.get(call.id);
      if (cutOff && !isJsonObject(call.arguments)) {
        const result: AgentToolResult = { content: TRUNCATED_CALL_NOTE, isError: true };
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
      const result = await deps.runTool(call.name, call.arguments ?? "", call.id);
      const ms = Date.now() - started;
      call.result = result.content;
      if (part) {
        part.status = result.isError ? "error" : "done";
        part.result = result.content;
        part.ms = ms;
        if (result.display) part.display = result.display;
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
      if (result.sources?.length) {
        let grew = false;
        for (const s of result.sources) {
          if (!sources.some((x) => x.url === s.url)) {
            sources.push(s);
            grew = true;
          }
        }
        if (grew) emit({ type: "sources", sources: [...sources] });
      }
      convo.push({ role: "tool", tool_call_id: call.id, content: result.content });
    });

    rounds++;
    if (deps.isFreeCall && roundCalls.every((c) => deps.isFreeCall!(c.name))) freeRounds++;
    else chargedRounds++;
    emit({ type: "round_end", round, calls: roundCalls.map((c) => ({ ...c })) });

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
    sources,
    errored,
    rounds,
    hitRoundCap,
    stoppedBy,
    stopReason,
    continuations,
    truncated,
    stalled,
    toolsRejected,
    images,
    parts: parts.filter((p) => p.type !== "text" || p.text.length > 0),
    transcript: convo.slice(boundary),
  };
}
