/**
 * One chat turn, from the first request to the saved reply.
 *
 * Lifted out of `streamInto` in the chat component, where it was five hundred
 * lines of closure over React state. It now writes to a `TurnSink` (the reply
 * being written) and reports to callbacks (meters, key prompts, completion), so
 * it runs the same whether or not a component is mounted, and a run started on
 * one conversation keeps going while the user reads another.
 *
 * What it does, in order: run the agent loop with live painting of text,
 * thinking and tool calls; give a build that produced nothing one prose-only
 * retry; reconcile citations against the sources actually retrieved; and settle
 * the reply, however the turn ended.
 */
import type { MessagePart } from "@/lib/agent-core/types";
import { getModelById } from "@/lib/catalog";
import { messageCostUsd } from "@/lib/chat/cost";
import { outputBudget, RESUME_INSTRUCTION, shouldContinue, stitch } from "@/lib/chat/continuation";
import { recoveryNote, recoveryOutcome } from "@/lib/chat/message-state";
import { settleParts, snapshotParts } from "@/lib/chat/parts";
import { callSignature, classifyRound } from "@/lib/chat/progress";
import {
  filesFromProse,
  proseFallbackNote,
  PROSE_FALLBACK_INSTRUCTION,
  shouldFallBackToProse,
  type ProseFile,
} from "@/lib/chat/prose-fallback";
import { summarizeRun } from "@/lib/chat/run-model";
import { runAgentLoop, type LoopMessage } from "@/lib/agent-core/loop";
import { snapshotEvents } from "@/lib/agent-core/snapshots";
import { TOOL_DOWNGRADE_NOTE } from "@/lib/chat/tool-support";
import { trimPolicyFor, trimToolTranscript } from "@/lib/chat/transcript-trim";
import type { Attachment, ChatMessage, StoredToolCall, WebSource } from "@/lib/chat/types";
import { bindWorkspace, toWorkspacePath } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { reconcileCitations, groundingWarning } from "@/lib/research/citations";
import { SSEHttpError } from "@/lib/sse-client";
import { isBookkeepingTool, isConcurrencySafeTool } from "@/lib/tools/spec";
import type { PreparedTurn } from "./prepare-turn";
import { planRetry, sleep, MAX_TURN_ATTEMPTS, type TurnFailure } from "./retry";
import type { RunClock, RunMeters } from "./run-store";
import type { ChatPost, ChatToolRunner } from "./tool-runner";

/** The reply being written. See `createTurnSink`. */
export interface TurnSink {
  patch: (partial: Partial<ChatMessage>) => void;
  persist: () => Promise<void>;
  current: () => ChatMessage | undefined;
}

/** What the turn reports while it runs. Every member is a repaint, never a decision. */
export interface TurnCallbacks {
  onMeters: (update: (m: RunMeters) => RunMeters) => void;
  onClock: (update: (c: RunClock) => RunClock) => void;
  /** The route wants a key the user has not given. */
  onKeyRequired: () => void;
  /** The route refused tools; remembered so the next turn skips the attempt. */
  onToolsUnsupported: () => void;
  /** The route took its tools through the prompt; remembered likewise. */
  onToolsViaText: () => void;
  onWorkspaceChanged: () => void;
  /** The answer's citations did not hold up against its sources. */
  onWarning: (warning: string) => void;
  /** The turn ended with an answer, not an error. */
  onComplete: (finalText: string) => void;
}

export interface RunChatTurnOptions {
  asstId: string;
  modelId: string;
  /** "" when there is no conversation. */
  conversationId: string;
  turn: PreparedTurn;
  /** How many resumptions this build chain has already spent. */
  resumeCount: number;
  ctrl: AbortController;
  post: ChatPost;
  runTool: ChatToolRunner["runTool"];
  /** Whether old tool rounds may be trimmed to fit the model's window. */
  trimTranscript: boolean;
  sink: TurnSink;
  callbacks: TurnCallbacks;
  /**
   * Text of an earlier, interrupted attempt at this same reply. The model is
   * asked to continue it, and what it writes is stitched on, so the bubble
   * reads as one answer rather than two.
   */
  continueFrom?: string;
}

/** How a turn ended, for the caller deciding whether to try again. */
export interface TurnResult {
  tools: StoredToolCall[];
  /** Set when the turn ended in an error the user would see. */
  failure?: TurnFailure;
  /** Anything reached the screen: text, or a tool that ran. */
  produced: boolean;
}

/**
 * Images a model returned, as attachments on its own message.
 *
 * Ids come from the position, not a UUID: this runs on every streamed image
 * event, and a fresh id each time would remount the `<img>` and make it flicker.
 */
export function toGeneratedAttachments(images: { url: string; mime?: string }[]): Attachment[] {
  return images.map((img, i) => ({
    id: `gen-${i}`,
    name: `image-${i + 1}.${(img.mime?.split("/")[1] ?? "png").replace("+xml", "")}`,
    kind: "image" as const,
    mime: img.mime || "image/png",
    // A data URL is ~4/3 of the bytes it carries; a remote URL has no size we
    // can know without fetching it.
    size: img.url.startsWith("data:") ? Math.floor((img.url.length * 3) / 4) : 0,
    dataUrl: img.url,
    generated: true,
  }));
}

/** Sent after the text of a reply that was cut off, to have it carried on. */
export const INTERRUPTED_INSTRUCTION =
  "Your previous message was cut off before it finished. Continue it from exactly where it " +
  "stopped. Output only the continuation: do not repeat text you already sent, do not re-open " +
  "a code fence that is already open, and do not add any preamble or apology.";

export async function runChatTurn(o: RunChatTurnOptions): Promise<TurnResult> {
  const { asstId, modelId, conversationId, ctrl, sink, post, resumeCount, callbacks: cb } = o;
  const { buildMode, buildStores, budget, routerMessages, toolProtocol, offeredDefs, sources } =
    o.turn;
  const reasoningParam = o.turn.reasoningEffort;
  const toolsEnabled = offeredDefs.length > 0;

  const prefix = o.continueFrom ?? "";
  let acc = prefix;
  let reasoning = "";
  let errored = false;
  let failure: TurnFailure | undefined;
  let errorCode: string | undefined;
  // Kept so a recovery that comes back empty can put the original sentence
  // back. The bubble's content is overwritten by the retry's own stream, and
  // "Retrying without tools…" is not a thing to leave a user looking at.
  let errorMessage = "";
  const tools: StoredToolCall[] = [];
  // Sources accumulate across tool rounds so every search in a turn is cited.
  const collectedSources: WebSource[] = sources ? [...sources] : [];
  // The turn as it happened, filled in place by the loop. Rendered and saved
  // from here while the run is still going.
  const liveParts: MessagePart[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSaved = Date.now();
  const flush = () => {
    flushTimer = null;
    sink.patch({
      content: acc,
      reasoning: reasoning || undefined,
      ...(liveParts.length ? { parts: snapshotParts(liveParts) } : {}),
    });
    // Saved as it goes, not only at the end. A long build used to exist
    // nowhere but this closure until its last token, so closing the tab — or
    // a crash, or a reload — lost all of it.
    if (Date.now() - lastSaved > 2_000) {
      lastSaved = Date.now();
      void sink.persist();
    }
  };
  const schedule = () => {
    if (flushTimer == null) flushTimer = setTimeout(flush, 48);
  };
  const clearFlush = () => {
    if (flushTimer != null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };
  sink.patch({ streamState: "streaming" });
  // Saved before the first token, not after it. A slow route can sit silent
  // for half a minute, and a reload in that window used to leave a question
  // with no trace that it had ever been asked of anything.
  void sink.persist();

  try {
    // Calls that have been announced but whose arguments are still arriving.
    // Shown alongside the finished ones so a tool appears the moment the model
    // starts writing it, rather than after a long silent pause.
    const liveTools = {
      settled: [] as StoredToolCall[],
      pending: new Map<string, StoredToolCall>(),
      painted: 0,
    };
    const paintLiveTools = (force: boolean) => {
      const now = Date.now();
      if (!force && now - liveTools.painted < 150) return;
      liveTools.painted = now;
      const done = new Set(liveTools.settled.map((c) => c.id));
      sink.patch({
        toolCalls: [
          ...liveTools.settled,
          ...[...liveTools.pending.values()].filter((c) => !done.has(c.id)),
        ],
        parts: snapshotParts(liveParts),
      });
    };
    const outcome = await runAgentLoop(
      (prefix
        ? [
            ...routerMessages,
            { role: "assistant", content: prefix },
            { role: "user", content: INTERRUPTED_INSTRUCTION },
          ]
        : routerMessages) as LoopMessage[],
      {
        stream: (messages, toolDefs) =>
          post({
              modelId,
              messages,
              reasoningEffort: reasoningParam,
              // Chat used to send no budget at all, so every turn ran at
              // whatever the route defaulted to — under half a landing page on
              // many of them, and the truncation was invisible.
              maxTokens: outputBudget(
                getModelById(modelId)?.maxOutput,
                budget.limits.outputCeiling,
              ),
              ...(toolDefs ? { tools: toolDefs } : {}),
              ...(toolDefs && toolProtocol ? { toolProtocol } : {}),
            }),
        runTool: o.runTool,
        toolDefs: toolsEnabled ? offeredDefs : [],
        maxRounds: budget.limits.maxRounds,
        maxContinuations: budget.limits.maxContinuations,
        shouldStop: () => budget.stop(),
        // What actually lets a long build finish. The loop re-sends every
        // prior round's tool results on every round, so round fifteen carries
        // rounds one to fourteen in full — measuring that honestly does not
        // raise the ceiling, and this lowers it.
        trimTranscript: o.trimTranscript
          ? // Budgeted against THIS model's window, not a constant. A flat 60k
            // characters is half the window on a 128k model and 1.6% of it on
            // Nemotron 3 Ultra — and trimming at 1.6% cost the agent files it
            // had every right to still remember, which it then re-read until
            // the loop detector killed the build.
            (convo, boundary) =>
              trimToolTranscript(convo, boundary, trimPolicyFor(getModelById(modelId)))
          : undefined,
        parts: liveParts,
        // Three searches in one reply used to run one after another. Only
        // reads and lookups qualify; see `isConcurrencySafeTool`.
        isConcurrencySafe: (name) => isConcurrencySafeTool(name),
        // Updating the checklist or asking a question is not work, and must not
        // use up the rounds the work needs.
        isFreeCall: isBookkeepingTool,
      },
      snapshotEvents({
        // A tool starting or finishing changes the parts without changing
        // the text, so it needs its own nudge to reach the screen.
        onEvent: (ev) => {
          if (ev.type === "tool_start" || ev.type === "tool_result") schedule();
        },
        onText: (t) => {
          acc = prefix ? stitch(prefix, t) : t;
          schedule();
        },
        onReasoning: (r) => {
          reasoning = r;
          schedule();
        },
        onToolCalls: (calls) => {
          liveTools.settled = calls;
          for (const c of calls) liveTools.pending.delete(c.id);
          paintLiveTools(true);
        },
        onToolCallProgress: (call) => {
          const first = !liveTools.pending.has(call.id);
          liveTools.pending.set(call.id, { id: call.id, name: call.name, arguments: call.args });
          paintLiveTools(first);
        },
        // A routed alias (Auto) is answered by a real model. Recorded on the
        // message so the label and the cost belong to whoever did the work.
        onMeta: (meta) => {
          if (meta.model && meta.model !== modelId) sink.patch({ model: meta.model });
        },
        onSources: (s) => sink.patch({ sources: s }),
        onUsage: (u) => {
          // Charged from reported usage rather than estimated up front: the
          // ceiling should stop a turn that has actually cost that much, not
          // one predicted to.
          const spent = messageCostUsd(
            modelId,
            u.promptTokens,
            u.completionTokens,
            u.imageTokens,
          );
          if (spent) {
            budget.chargeUsd(spent);
            cb.onMeters((s) => ({ ...s, spentUsd: budget.spentUsd }));
          }
          sink.patch({
            promptTokens: u.promptTokens,
            completionTokens: u.completionTokens,
            ...(u.imageTokens ? { imageTokens: u.imageTokens } : {}),
          });
        },
        // What a round accomplished, and what it asked for. The rules live in
        // `lib/chat/progress.ts` — they used to be inline here, and counted
        // only writes as progress, which made two rounds of research look
        // identical to a stuck model and halted exactly the builds this guard
        // was meant to protect.
        onRoundComplete: (calls) => {
          if (calls.length && calls.every((c) => isBookkeepingTool(c.name))) return;
          budget.completeRound(classifyRound(calls));
          budget.noteCalls(calls.map(callSignature));
          cb.onMeters((s) => ({
            ...s,
            rounds: budget.roundsUsed,
            spentUsd: budget.spentUsd,
          }));
          cb.onClock((c) => ({ ...c, elapsedMs: budget.elapsedMs }));
        },
        // The third meter. A user watching a long build should see the number
        // that will actually stop it, rather than meeting it as a provider
        // error on round eighteen.
        onContextGrowth: (chars) => cb.onMeters((s) => ({ ...s, contextChars: chars })),
        // The route refused the tools it was offered and answered without
        // them. Said out loud on this turn, and remembered so the next turn
        // does not pay for the same downgrade round trip.
        onCapability: (capability) => {
          if (capability !== "tools") return;
          cb.onToolsUnsupported();
          sink.patch({ capabilityNote: TOOL_DOWNGRADE_NOTE });
        },
        // The route took its tools through the prompt. Nothing to tell the
        // user — the tools worked — but worth remembering, so the next round
        // skips the native attempt this route is known to reject.
        onToolProtocol: () => cb.onToolsViaText(),
        onError: (e) => {
          errored = true;
          errorCode = e.code;
          errorMessage = e.message;
          failure = { message: e.message, code: e.code };
          clearFlush();
          if (e.code === "key_required") cb.onKeyRequired();
          // A resumed reply keeps the text it already had; the failure is a
          // note under it, not a replacement for it.
          sink.patch(
            prefix
              ? { content: acc, recoveryNote: `Could not finish: ${e.message}` }
              : { content: e.message, error: true },
          );
        },
        // Shown live rather than only at the end: a resume costs a full round
        // trip, and the alternative is a stall the user cannot account for.
        onContinue: (attempt) => sink.patch({ continuations: attempt }),
        // Painted as they arrive. An image model often sends the picture
        // before any text, so waiting for the turn to end would leave the
        // user watching an empty bubble for the whole generation.
        onImages: (imgs) => sink.patch({ attachments: toGeneratedAttachments(imgs) }),
      }),
    );

    acc = prefix ? stitch(prefix, outcome.content) : outcome.content;
    reasoning = outcome.reasoning;
    for (const s of outcome.sources) {
      if (!collectedSources.some((x) => x.url === s.url)) collectedSources.push(s);
    }
    tools.length = 0;
    tools.push(...outcome.toolCalls);

    // A build that could not get its file through a tool call gets one more
    // chance, in the one channel the model has already proved it can use.
    //
    // Measured on Nemotron 3 Ultra: 48,992 characters of a complete NASA
    // landing page when asked in prose, and zero tool calls across three runs
    // and two direct probes when asked to write the same file through
    // `workspace create`. See `lib/chat/prose-fallback.ts`. Gated hard — the
    // round must have produced nothing at all, and the turn must still have
    // budget — so the common case never pays for it.
    let proseFiles: ProseFile[] = [];
    if (
      buildMode &&
      !ctrl.signal.aborted &&
      !budget.exhausted &&
      conversationId &&
      shouldFallBackToProse({
        stalled: outcome.stalled,
        errored,
        errorCode,
        content: outcome.content,
        filesWritten: (await workspaceSnapshot(conversationId)).files.length,
      })
    ) {
      // A recovery is not a failure, and must stop presenting itself as one
      // for the minute it takes.
      //
      // `onError` above set `error: true`; `patchMessage` is a shallow merge,
      // so it survives every content-only patch the stream below makes; and
      // this fallback is *gated on that very flag*. Without this line the
      // whole build streams inside the error style — red, unwrapped, artifact
      // card suppressed — which is exactly what a user reported seeing. What
      // actually happened is recorded as a note once the retry ends.
      sink.patch({ content: "Retrying without tools…", error: undefined });
      let text = "";
      // Resumed exactly like an ordinary answer. Without this the fallback
      // hands back whatever fitted in one output budget, and a landing page
      // does not: the first live run of this path produced 939 lines of a page
      // whose stylesheet stopped mid-rule, which renders as an unstyled
      // document and reads as a worse failure than none.
      for (let resume = 0; ; resume++) {
        const prior = text;
        let segment = "";
        let finish: string | undefined;
        for await (const ev of post({
            modelId,
            messages: [
              ...(routerMessages as LoopMessage[]),
              { role: "user", content: PROSE_FALLBACK_INSTRUCTION },
              ...(prior
                ? [
                    { role: "assistant", content: prior },
                    { role: "user", content: RESUME_INSTRUCTION },
                  ]
                : []),
            ],
            reasoningEffort: reasoningParam,
            maxTokens: outputBudget(getModelById(modelId)?.maxOutput, budget.limits.outputCeiling),
          })) {
          if (ev.type === "delta") {
            segment += ev.text;
            text = prior ? stitch(prior, segment) : segment;
            acc = text;
            schedule();
          } else if (ev.type === "usage") {
            const spent = messageCostUsd(modelId, ev.promptTokens, ev.completionTokens);
            if (spent) budget.chargeUsd(spent);
          } else if (ev.type === "done") {
            finish = ev.finishReason;
          }
        }
        sink.patch({ continuations: resume + 1 });
        if (!shouldContinue(finish, resume, budget.limits.maxContinuations)) break;
        if (budget.exhausted || ctrl.signal.aborted) break;
      }
      proseFiles = filesFromProse(text);
      const recovery = recoveryOutcome({ text, files: proseFiles.length });
      if (recovery === "nothing") {
        // The retry added nothing, so the sentence the user needs is the one
        // from before it — not the placeholder above, and not an empty bubble.
        sink.patch({ content: errorMessage || acc, error: true });
      } else {
        // Text is an answer even when no file parsed out of it. Presenting
        // several thousand words of a finished page as an error is the bug
        // this whole path had; saying "no files in the answer" as a note is
        // the honest version, and it leaves the answer readable.
        errored = false;
        sink.patch({
          error: undefined,
          recoveryNote: recoveryNote(recovery) ?? undefined,
        });
        if (proseFiles.length) {
          const stores = buildStores ?? (await bindWorkspace(conversationId));
          for (const f of proseFiles) {
            const abs = toWorkspacePath(f.path);
            if (abs) await stores.files.write(abs, f.text);
          }
          cb.onWorkspaceChanged();
        }
        acc = text;
      }
    }

    clearFlush();
    if (!errored) {
      failure = undefined;
      // Citation integrity (§4.6): reconcile the answer against the sources it
      // was actually given, so a marker cannot point at a source that was never
      // retrieved, and the list shown is exactly what the answer cites. Only
      // applied when sources were supplied — otherwise there is nothing to
      // reconcile against and stripping `[1]` would mangle ordinary prose.
      let finalText = acc;
      let finalSources = collectedSources;
      let warning: string | null = null;
      if (collectedSources.length) {
        const reconciled = reconcileCitations(acc, collectedSources);
        warning = groundingWarning(reconciled, true);
        // A model that cited nothing has produced an answer whose sources we
        // cannot vouch for; keep its text and the full list rather than
        // silently dropping every source it ignored.
        if (!reconciled.uncited) {
          finalText = reconciled.text;
          finalSources = reconciled.sources;
        }
      }

      // A stall that produced nothing must say so. Observed on a 550B model:
      // two rounds, a written plan, then the provider went quiet and the turn
      // ended with a blank bubble and no error — indistinguishable from a model
      // that had nothing to say. The workspace and plan really are saved, so
      // asking again continues rather than restarts.
      if (proseFiles.length) {
        finalText = `${finalText}\n\n${proseFallbackNote(proseFiles)}`.trim();
      } else if (outcome.stalled && !finalText.trim()) {
        finalText =
          "The provider stopped sending mid-answer, so this turn produced nothing. " +
          "The plan and workspace are saved — ask again to continue from here. " +
          "A smaller model in the same family will answer far faster if this keeps happening.";
      }

      sink.patch({
        content: finalText,
        // A budget stop is carried as structured fields rather than appended
        // to the prose. It used to be one italic line — "Ask again to
        // continue" — which is a dead end dressed as an instruction: the user
        // had to work out what to type, and whatever they typed restated a
        // goal the workspace already knew, so the model redid finished work.
        // `components/chat/budget-stop.tsx` turns it into a control.
        ...(outcome.stoppedBy
          ? { stoppedBy: outcome.stoppedBy, stopReason: outcome.stopReason }
          : {}),
        ...(resumeCount ? { resumeCount } : {}),
        reasoning: reasoning || undefined,
        ...(finalSources.length ? { sources: [...finalSources] } : {}),
        ...(outcome.continuations ? { continuations: outcome.continuations } : {}),
        ...(outcome.truncated ? { truncated: true } : {}),
        ...(outcome.images.length
          ? { attachments: toGeneratedAttachments(outcome.images) }
          : {}),
      });
      if (warning) cb.onWarning(warning);
      cb.onComplete(finalText);
    }
  } catch (e) {
    clearFlush();
    if ((e as Error).name === "AbortError") {
      if (acc) sink.patch({ content: acc, reasoning: reasoning || undefined });
    } else {
      const msg = e instanceof SSEHttpError ? e.message : (e as Error).message;
      errored = true;
      failure =
        e instanceof SSEHttpError
          ? { message: msg, code: e.code, status: e.status }
          : { message: msg, network: e instanceof TypeError };
      if (e instanceof SSEHttpError && (e.code === "key_required" || e.status === 402))
        cb.onKeyRequired();
      sink.patch({
        content: acc || msg,
        error: !acc,
        ...(prefix ? { recoveryNote: `Could not finish: ${msg}` } : {}),
      });
    }
  } finally {
    // The run, in one sentence, for the panel footer. Written from the calls
    // that actually happened rather than from the budget, so it says what was
    // produced rather than what was permitted.
    cb.onMeters((s) => ({
      ...s,
      rounds: budget.roundsUsed,
      spentUsd: budget.spentUsd,
      summary: summarizeRun(tools, budget.elapsedMs, budget.spentUsd) || undefined,
    }));
    cb.onClock((c) => ({ ...c, elapsedMs: budget.elapsedMs }));
    // The turn is over however it ended. Whatever was still "running" was cut
    // short, and the message is no longer in flight.
    clearFlush();
    sink.patch({
      streamState: undefined,
      ...(liveParts.length ? { parts: settleParts(liveParts) } : {}),
    });
    await sink.persist();
  }

  const produced =
    acc.trim().length > prefix.trim().length ||
    tools.length > 0 ||
    liveParts.some((p) => p.type === "tool");
  return { tools, failure: errored ? failure : undefined, produced };
}

/**
 * `runChatTurn`, tried again after a short wait when the failure was transient
 * and nothing had reached the screen. See `retry.ts` for the rules.
 *
 * The same budget, controller and sink carry across attempts, so a retried turn
 * is still one turn: one bubble, one spend ceiling, one Stop.
 */
export async function runChatTurnWithRetry(
  o: RunChatTurnOptions,
  retry: {
    /** A wait is starting; `until` is when the next attempt begins. */
    onRetry?: (attempt: number, max: number, until: number) => void;
    maxAttempts?: number;
    random?: () => number;
  } = {},
): Promise<TurnResult> {
  const max = retry.maxAttempts ?? MAX_TURN_ATTEMPTS;
  for (let attempt = 1; ; attempt++) {
    const result = await runChatTurn(o);
    const plan = planRetry(
      { failure: result.failure, produced: result.produced, aborted: o.ctrl.signal.aborted },
      attempt,
      max,
      retry.random,
    );
    if (!plan.retry) return result;
    // Not red while waiting: the error is not the outcome yet.
    o.sink.patch({ content: o.continueFrom ?? "", error: undefined, streamState: "streaming" });
    retry.onRetry?.(attempt + 1, max, Date.now() + plan.delayMs);
    try {
      await sleep(plan.delayMs, o.ctrl.signal);
    } catch {
      // Stopped during the wait: the last failure is the honest outcome.
      o.sink.patch({
        content: result.failure?.message ?? "",
        error: true,
        streamState: undefined,
      });
      await o.sink.persist();
      return result;
    } finally {
      retry.onRetry?.(0, max, 0);
    }
  }
}
