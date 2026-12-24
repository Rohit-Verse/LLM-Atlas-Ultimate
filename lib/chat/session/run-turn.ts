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
 *
 * A request that fails is made again, or made to another model, from inside the
 * loop (`lib/agent-core/recovery.ts`), so everything the turn had already done
 * is kept.
 */
import { isAccessCode } from "@/lib/billing/access-notice";
import { roomFor, summarise } from "@/lib/agent-core/compact";
import { pickUp } from "@/lib/agent-core/pick-up";
import { createRecovery, failureReason } from "@/lib/agent-core/recovery";
import type { MessagePart } from "@/lib/agent-core/types";
import { getModelById } from "@/lib/catalog";
import { messageCostUsd } from "@/lib/chat/cost";
import { outputBudget, RESUME_INSTRUCTION, shouldContinue, stitch } from "@/lib/chat/continuation";
import { recoveryNote, recoveryOutcome } from "@/lib/chat/message-state";
import { settleParts, snapshotParts } from "@/lib/chat/parts";
import { classifyCall, classifyRound } from "@/lib/chat/progress";
import { claimsChange } from "@/lib/agent-core/replies";
import { THINKING } from "@/lib/agent-core/thinking";
import { blockKey, filesIn } from "@/lib/chat/artifact-extract";
import { shownFiles, textFiles, toolFiles } from "@/lib/chat/made-files";
import { toRelativePath } from "@/lib/chat/workspace/fs";
import { keepWritten } from "@/lib/chat/workspace/sync";
import { PROSE_FALLBACK_INSTRUCTION, shouldFallBackToProse } from "@/lib/chat/prose-fallback";
import { runAgentLoop, type LoopMessage } from "@/lib/agent-core/loop";
import { snapshotEvents } from "@/lib/agent-core/snapshots";
import { followSwaps, modelName } from "@/lib/agent-core/swap";
import { TOOL_DOWNGRADE_NOTE } from "@/lib/chat/tool-support";
import { trimPolicyFor, trimToolTranscript } from "@/lib/chat/transcript-trim";
import type { Attachment, ChatMessage, StoredToolCall } from "@/lib/chat/types";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import { reconcileCitations, groundingWarning } from "@/lib/research/citations";
import { SSEHttpError } from "@/lib/sse-client";
import { isMcpToolName } from "@/lib/mcp/protocol";
import { isBookkeepingTool, isConcurrencySafeTool, isUpkeepTool } from "@/lib/tools/spec";
import { createBuildFinishCheck } from "./finish";
import type { PlanGate } from "./plan-first";
import type { PreparedTurn } from "./prepare-turn";
import type { TurnFailure } from "./retry";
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
  /** A file of the text was kept, or changed. */
  onFiles?: () => void;
  /** The route wants a key the user has not given. */
  onKeyRequired: () => void;
  /** The route refused tools; remembered so the next turn skips the attempt. */
  onToolsUnsupported: (modelId: string) => void;
  /** The route took its tools through the prompt; remembered likewise. */
  onToolsViaText: (modelId: string) => void;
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
  /** Set when the turn shows a plan first. The runner asks it about every call. */
  plan?: PlanGate;
  /** Whether old tool rounds may be trimmed to fit the model's window. */
  trimTranscript: boolean;
  sink: TurnSink;
  callbacks: TurnCallbacks;
  /**
   * What this same reply had done before it was cut off or a limit ended it. It
   * goes on from there: the steps stand, and a text that broke off is finished
   * in place, so it reads as one answer rather than two. `more` is for one that
   * had ended in whole sentences with work left.
   */
  carryOn?: { parts: readonly MessagePart[]; more?: string };
  /** Models the turn may move to when its own cannot answer, best first. */
  fallbackModels?: (modelId: string) => readonly string[];
  /** What a request cost the person. The list price unless told otherwise. */
  costOf?: typeof messageCostUsd;
  /** For tests: no jitter, no real waiting. */
  wait?: { random?: () => number; sleep?: (ms: number, signal: AbortSignal) => Promise<void> };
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

/** A line with nothing but the marks that close a block of code, and the line after it begun. */
const BLOCK_END = /(?:^|\n) {0,3}`{3,}[ \t]*\r?\n/;

export async function runChatTurn(o: RunChatTurnOptions): Promise<TurnResult> {
  const { modelId, conversationId, ctrl, sink, post, resumeCount, callbacks: cb } = o;
  const { buildMode, budget, routerMessages, toolProtocol, offeredDefs, cited } = o.turn;
  const thinking = { reasoningEffort: o.turn.reasoningEffort, thinkingTokens: o.turn.thinkingTokens };
  const toolsEnabled = offeredDefs.length > 0;
  const costOf = o.costOf ?? messageCostUsd;

  const before = o.carryOn ? pickUp(o.carryOn.parts, o.carryOn.more) : null;
  const cut = before?.cut ?? "";
  let acc = cut;
  let reasoning = "";
  let errored = false;
  let failure: TurnFailure | undefined;
  let errorCode: string | undefined;
  // Kept so a recovery that comes back empty can put the original sentence
  // back. The bubble's content is overwritten by the retry's own stream, and
  // "Retrying without tools…" is not a thing to leave a user looking at.
  let errorMessage = "";
  const tools: StoredToolCall[] = [];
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
  // Whatever ended an earlier attempt at this reply is over.
  sink.patch({
    streamState: "streaming",
    cutShort: undefined,
    truncated: undefined,
    stoppedBy: undefined,
    stopReason: undefined,
    ...(before ? { content: cut, parts: snapshotParts(before.parts) } : {}),
  });
  /** On screen while the run is held up; gone with the next sign of life. */
  let waiting = false;
  const wait = (text: string, until?: number) => {
    waiting = true;
    cb.onMeters((m) => ({ ...m, waiting: { text, until } }));
  };
  const waitOver = () => {
    if (waiting) cb.onMeters((m) => ({ ...m, waiting: undefined }));
    waiting = false;
  };
  /** Which model to ask, and what to do when it does not answer. */
  const model = createRecovery({
    modelId,
    signal: ctrl.signal,
    fallbacks: () => o.fallbackModels?.(modelId) ?? [],
    onWait: ({ modelId: id, delayMs, failure: f }) => wait(`${modelName(id)}: ${failureReason(f)}`, Date.now() + delayMs),
    onSwitch: ({ from, to, failure: f }) =>
      sink.patch({
        model: to,
        recoveryNote: `${modelName(from)} could not carry on: ${failureReason(f)}. ${modelName(to)} took over.`,
      }),
    ...o.wait,
  });
  const follow = followSwaps(model, {
    onWaiting: wait,
    // Recorded on the message, so its name and its cost belong to whoever did the work.
    onSwap: ({ to, text }) => sink.patch({ model: to, ...(text ? { recoveryNote: `${text}.` } : {}) }),
  });
  const spec = () => getModelById(model.modelId);
  /** Something was written, moved or ticked off in this turn. */
  let changed = false;
  const finishCheck = createBuildFinishCheck();
  const stepsNow = async () => (conversationId ? ((await workspaceSnapshot(conversationId).catch(() => null))?.tasks ?? []) : []);
  /** Until there are files, the tool that changes them is not offered: a new one is written in the reply, where it can be watched. */
  let hasFiles = o.turn.hasFiles;
  const excerpts = new Set<string>();
  /**
   * Make files of what stands in the text so far: as soon as one is finished,
   * so that closing the page a moment later loses nothing, and before a tool
   * or the next request counts on them. Returns the ones that were only shown
   * in part. One after another: two at once would each think the file is new.
   */
  const filesThere = async () => (conversationId ? ((await workspaceSnapshot(conversationId).catch(() => null))?.files ?? []).map((f) => toRelativePath(f.path)) : []);
  let keeping: Promise<unknown> = Promise.resolve();
  const keepSoFar = (): Promise<string[]> => {
    const next = keeping.then(keepNow);
    keeping = next;
    return next;
  };
  const keepNow = async (): Promise<string[]> => {
    const files = conversationId ? textFiles(liveParts).filter((f) => f.complete !== false) : [];
    const shown = conversationId && hasFiles ? shownFiles(liveParts) : [];
    if (!files.length && !shown.length) return [];
    const byTool = toolFiles(liveParts);
    const { kept, parts } = await keepWritten(conversationId, o.asstId, files, byTool).catch(() => ({ kept: [], parts: [] }));
    if (kept.length) {
      changed = hasFiles = true;
      cb.onFiles?.();
    }
    if (parts.length) {
      for (const f of parts) excerpts.add(blockKey(f));
      sink.patch({ excerpts: [...excerpts] });
    }
    const there = shown.length ? await filesThere() : [];
    return [...new Set([...parts.map((f) => f.path), ...shown.filter((p) => there.includes(p) && !files.some((f) => f.path === p))])].filter((p) => !byTool.includes(p));
  };
  let looking: ReturnType<typeof setTimeout> | null = null;
  let lastEnd = -1;
  /** Look for a file that is finished whenever the text has gained the line that ends a block. */
  const maybeFinished = (text: string) => {
    const from = Math.max(0, text.length - 200);
    const at = text.slice(from).search(BLOCK_END);
    if (at < 0 || from + at === lastEnd) return;
    lastEnd = from + at;
    looking ??= setTimeout(() => {
      looking = null;
      if (!ctrl.signal.aborted) void keepSoFar();
    }, 120);
  };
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
      routerMessages as LoopMessage[],
      {
        pickedUp: before,
        sources: cited,
        stream: async function* (messages, all) {
          // What was just written may be the first file there is to change.
          await keepSoFar();
          const some = hasFiles ? all : all?.filter((d) => d.function.name !== "workspace");
          const toolDefs = some?.length ? some : undefined;
          yield* post({
            modelId: model.modelId,
            messages,
            ...thinking,
            // Chat used to send no budget at all, so every turn ran at
            // whatever the route defaulted to — under half a landing page on
            // many of them, and the truncation was invisible.
            maxTokens: outputBudget(spec()?.maxOutput, budget.limits.outputCeiling),
            ...(toolDefs ? { tools: toolDefs } : {}),
            // Learned about the model the turn started on, not any other.
            ...(toolDefs && toolProtocol && model.modelId === modelId ? { toolProtocol } : {}),
          });
        },
        recover: model.recover,
        // A model that says what it will do next and stops is asked to do it.
        maxNudges: 2,
        didChange: (name, args, result) => {
          const did =
            !result.isError &&
            classifyCall({ id: "", name, arguments: args, result: result.content }) === "productive";
          if (did) changed = true;
          return did;
        },
        beforeFinish: async ({ content }) => {
          // A plan the model wrote as its answer is put to the person as one.
          if (o.plan?.planning) return budget.outside(() => o.plan!.beforeFinish(content));
          const parts = await keepSoFar();
          // An answer may show a few lines of a file. Only one that says it changed them is taken at its word.
          if (!buildMode && !(parts.length && claimsChange(content))) return null;
          return finishCheck(content, { changed, parts, tasks: await stepsNow(), files: await filesThere() });
        },
        compact: (older) =>
          summarise(older, {
            maxChars: Math.floor(roomFor(spec()) * 0.7),
            ask: async (system, user) => {
              let text = "";
              for await (const ev of post({
                modelId: model.modelId,
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: user },
                ],
                thinkingTokens: THINKING.aside,
                maxTokens: 4_000,
              })) {
                if (ev.type === "delta") text += ev.text;
                else if (ev.type === "usage") {
                  budget.chargeUsd(costOf(model.modelId, ev.promptTokens, ev.completionTokens));
                } else if (ev.type === "error") throw new Error(ev.message);
              }
              return text;
            },
          }),
        compactAtChars: () => roomFor(spec()),
        signal: ctrl.signal,
        runTool: async (name, args, id) => {
          await keepSoFar();
          const result = await o.runTool(name, args, id);
          if (!hasFiles && !isBookkeepingTool(name)) hasFiles = (await filesThere()).length > 0;
          return result;
        },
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
              trimToolTranscript(convo, boundary, trimPolicyFor(spec()))
          : undefined,
        parts: liveParts,
        // Three searches in one reply used to run one after another. Only
        // reads and lookups qualify; see `isConcurrencySafeTool`.
        isConcurrencySafe: (name) => isConcurrencySafeTool(name),
        // Updating the checklist or asking a question is not work, and must not
        // use up the rounds the work needs.
        isFreeCall: isBookkeepingTool,
        restsAfterUse: isUpkeepTool,
        // Files and answers are both written in the reply. And nothing here
        // changes on its own, so asking the same thing a third time is no use,
        // except of a connector, which may be waiting for something.
        answersInWords: true,
        loopGuard: { warnAt: 2, refuseAt: 2, isPolling: isMcpToolName },
      },
      snapshotEvents({
        // A tool starting or finishing changes the parts without changing
        // the text, so it needs its own nudge to reach the screen.
        onEvent: (ev) => {
          follow(ev);
          if (ev.type === "text_rewind") liveTools.pending.clear();
          if (ev.type === "tool_start" || ev.type === "tool_result") schedule();
          else if (ev.type === "round_start" || ev.type === "text" || ev.type === "thinking" || ev.type === "tool_writing") waitOver();
        },
        onText: (t) => {
          acc = t;
          schedule();
          maybeFinished(t);
        },
        onReasoning: (r) => {
          reasoning = r;
          schedule();
        },
        onToolCalls: (calls) => {
          liveTools.settled = [...(before?.calls ?? []), ...calls];
          for (const c of calls) liveTools.pending.delete(c.id);
          paintLiveTools(true);
        },
        onToolCallProgress: (call) => {
          const first = !liveTools.pending.has(call.id);
          liveTools.pending.set(call.id, { id: call.id, name: call.name, arguments: call.args });
          paintLiveTools(first);
        },
        onSources: (s) => sink.patch({ sources: s }),
        onUsage: (u) => {
          // Charged from reported usage rather than estimated up front: the
          // ceiling should stop a turn that has actually cost that much, not
          // one predicted to.
          const spent = costOf(
            model.modelId,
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
          cb.onToolsUnsupported(model.modelId);
          sink.patch({ capabilityNote: TOOL_DOWNGRADE_NOTE });
        },
        // The route took its tools through the prompt. Nothing to tell the
        // user — the tools worked — but worth remembering, so the next round
        // skips the native attempt this route is known to reject.
        onToolProtocol: () => cb.onToolsViaText(model.modelId),
        onError: (e) => {
          errored = true;
          errorCode = e.code;
          errorMessage = e.message;
          failure = { message: e.message, code: e.code };
          clearFlush();
          if (e.code === "key_required") cb.onKeyRequired();
          // A reply keeps the text it already has; the failure is a note
          // under it, not a replacement for it.
          sink.patch(acc.trim() ? { content: acc, cutShort: e.message } : { content: e.message, error: true });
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

    acc = outcome.content;
    reasoning = outcome.reasoning;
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
      sink.patch({ content: "", error: undefined, cutShort: undefined });
      wait("That did not come through, so it is asked for once more");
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
            modelId: model.modelId,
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
            ...thinking,
            maxTokens: outputBudget(spec()?.maxOutput, budget.limits.outputCeiling),
          })) {
          if (ev.type === "delta") {
            waitOver();
            segment += ev.text;
            text = prior ? stitch(prior, segment) : segment;
            acc = text;
            schedule();
          } else if (ev.type === "usage") {
            const spent = costOf(model.modelId, ev.promptTokens, ev.completionTokens);
            if (spent) budget.chargeUsd(spent);
          } else if (ev.type === "done") {
            finish = ev.finishReason;
          }
        }
        sink.patch({ continuations: resume + 1 });
        if (!shouldContinue(finish, resume, budget.limits.maxContinuations)) break;
        if (budget.exhausted || ctrl.signal.aborted) break;
      }
      const recovery = recoveryOutcome({ text, files: filesIn(text).length });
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
        acc = text;
      }
    }

    clearFlush();
    if (!errored) {
      failure = undefined;
      // Citation integrity (§4.6): reconcile the answer against the sources it
      // was actually given, so a marker cannot point at a source that was never
      // retrieved, and the list shown is exactly what the reply cites. Only
      // applied when there are sources — otherwise there is nothing to
      // reconcile against and stripping `[1]` would mangle ordinary prose. Nor
      // to a reply a limit ended: carried on, it goes by the numbers it has.
      let finalText = acc;
      let finalSources = outcome.stoppedBy ? [...cited.list] : [];
      let warning: string | null = null;
      if (cited.list.length && !outcome.stoppedBy) {
        const last = liveParts.findLast((p) => p.type === "text" || p.type === "tool");
        const own = last?.type === "text" && last.text.trim() === outcome.content.trim() ? last : null;
        const led = liveParts.filter((p) => p.type === "text").filter((p) => p !== own);
        const settled = reconcileCitations(acc, cited.list, led.map((p) => p.text));
        if (cited.found.length) warning = groundingWarning(settled, true);
        if (!settled.uncited || settled.invalid.length) {
          finalText = settled.text;
          led.forEach((p, i) => (p.text = settled.before[i]));
          if (own) own.text = settled.text;
        }
        // An answer that cites nothing still shows the pages it had looked at,
        // rather than silently dropping every one it ignored.
        finalSources = settled.uncited ? cited.found.filter((s) => /^https?:/i.test(s.url)) : settled.sources;
      }

      // A stall that produced nothing must say so. Observed on a 550B model:
      // two rounds, a written plan, then the provider went quiet and the turn
      // ended with a blank bubble and no error, indistinguishable from a model
      // that had nothing to say.
      if (outcome.stalled && !finalText.trim()) {
        finalText = `${modelName(model.modelId)} went quiet before it answered. ${changed ? "What it made so far is kept. " : ""}Try again, or pick another model.`;
      } else if (outcome.empty && !finalText.trim() && !outcome.toolCalls.length && !outcome.images.length) {
        finalText = `${modelName(model.modelId)} ended without an answer. Try again, or pick another model.`;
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
          ? { stoppedBy: outcome.stoppedBy, stopReason: outcome.stopReason === "loop" ? "looping" : outcome.stopReason }
          : {}),
        ...(resumeCount ? { resumeCount } : {}),
        reasoning: reasoning || undefined,
        sources: finalSources.length ? finalSources : undefined,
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
      // A spent plan or a sign-in wall has its own dialog; see `access-notice.ts`.
      if (e instanceof SSEHttpError && !isAccessCode(e.code) && (e.code === "key_required" || e.status === 402))
        cb.onKeyRequired();
      sink.patch(acc.trim() ? { content: acc, cutShort: msg } : { content: msg, error: true });
    }
  } finally {
    cb.onMeters((s) => ({
      ...s,
      waiting: undefined,
      rounds: budget.roundsUsed,
      spentUsd: budget.spentUsd,
    }));
    cb.onClock((c) => ({ ...c, elapsedMs: budget.elapsedMs }));
    // The turn is over however it ended. Whatever was still "running" was cut
    // short, and the message is no longer in flight.
    clearFlush();
    if (looking) clearTimeout(looking);
    // What comes next reads the files, and must not find one half kept.
    await keeping.catch(() => {});
    sink.patch({
      streamState: undefined,
      ...(liveParts.length ? { parts: settleParts(liveParts) } : {}),
    });
    await sink.persist();
  }

  const toolsRun = (parts: readonly MessagePart[]) => parts.filter((p) => p.type === "tool").length;
  const produced = acc.trim().length > cut.trim().length || toolsRun(liveParts) > toolsRun(before?.parts ?? []);
  return { tools, failure: errored ? failure : undefined, produced };
}
