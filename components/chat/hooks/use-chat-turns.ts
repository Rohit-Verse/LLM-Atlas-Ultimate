"use client";

import * as React from "react";
import { refreshQuota } from "@/lib/hooks/use-quota";
import { getModelById, modelAccess } from "@/lib/catalog";
import { verifyEntryOf, type VerifyTarget } from "@/lib/chat/artifact-doc";
import { isExecutable } from "@/lib/chat/artifact-sandbox";
import { describeGiveUp, repairLimitsFor, type RepairState } from "@/lib/chat/artifact-repair";
import { runArtifactRepair } from "@/lib/chat/artifact-repair-run";
import { verifyArtifactInBrowser } from "@/lib/chat/artifact-verify-browser";
import type { StopReason } from "@/lib/chat/build-budget";
import { ancestorsOf, keepRecentFor, shouldAutoCompact, type FoldSummary } from "@/lib/chat/compact";
import { entryPathOf, fileKind } from "@/lib/chat/file-kinds";
import { filesInText, toolFiles } from "@/lib/chat/made-files";
import { paidUsd } from "@/lib/chat/paid";
import { extractMemory } from "@/lib/chat/memory";
import { needsWeb } from "@/lib/chat/needs-web";
import { resumeInstruction, shouldAutoResume } from "@/lib/chat/resume";
import { holdQueue } from "@/lib/chat/queue";
import { afterTurn } from "@/lib/chat/session/after-turn";
import { ask } from "@/lib/chat/session/asks";
import { partsOf } from "@/lib/chat/parts";
import { proposeMemories } from "@/lib/chat/session/memory-proposals";
import { browserTurnPorts } from "@/lib/chat/session/browser-ports";
import { createPlanGate } from "@/lib/chat/session/plan-first";
import { prepareTurn, type PreparedTurn, type ProjectSnapshot } from "@/lib/chat/session/prepare-turn";
import { runRepairTurn } from "@/lib/chat/session/repair-turn";
import { EMPTY_RUN_METERS, isRunning, NO_CONVERSATION, stopRun, useChatRunStore } from "@/lib/chat/session/run-store";
import { runChatTurn } from "@/lib/chat/session/run-turn";
import { fallbackModelsFor } from "@/lib/catalog/fallback";
import { getRouteEnv } from "@/lib/hooks/use-route-env";
import { makeChatToolRunner, type ChatPost } from "@/lib/chat/session/tool-runner";
import { createTurnSink } from "@/lib/chat/session/turn-sink";
import { shouldOfferTools, toolSupportFor } from "@/lib/chat/tool-support";
import type { FetchedPage } from "@/lib/chat/tools";
import type { WireEvent } from "@/lib/agent-core/loop";
import { uuid, type Attachment, type ChatMessage, type WebSource } from "@/lib/chat/types";
import { toRelativePath } from "@/lib/chat/workspace/fs";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import type { useTTS } from "@/lib/hooks/use-speech";
import { resolveTool } from "@/lib/mcp/bridge";
import type { Connector } from "@/lib/mcp/registry";
import { featureAllowed } from "@/lib/store/entitlements-store";
import { runResearch, type RoundReport } from "@/lib/research/run";
import { localPlanner } from "@/lib/research/planner";
import { announce } from "@/lib/atlas-events";
import { postSSE } from "@/lib/sse-client";
import { useChatStore } from "@/lib/store/chat-store";
import { isEnabled } from "@/lib/store/flags-store";
import { buildSystemPrompt, useSettingsStore } from "@/lib/store/settings-store";
import type { MemoryItem } from "@/lib/chat/memory";
import type { AtlasToolPorts } from "@/lib/tools/atlas";


export interface ResearchView {
  rounds: RoundReport[];
  done: boolean;
}

/** Everything a turn reads from the page. Rebuilt every render; read at call time. */
export interface TurnContext {
  activeModelId: string;
  keyHeaders: Record<string, string>;
  /** A request would need a key the user has not given. */
  needsKey: (modelId: string) => boolean;
  openKeyDialog: () => void;
  githubKey?: string;
  toolSupport: { negatives: Record<string, number>; viaText: Record<string, number> };
  recordToolsUnsupported: (modelId: string) => void;
  recordToolsViaText: (modelId: string) => void;
  memItems: MemoryItem[];
  memorySummary?: string;
  addMemory: (fact: string, source: "auto") => void;
  incognito: boolean;
  project: ProjectSnapshot | null;
  pendingProjectId: string | null;
  clearPendingProject: () => void;
  connectors: Connector[];
  skillCount: number;
  /** The file of this chat that is on screen, by name. */
  openFile?: string;
  /** One of its files changed. */
  refreshFiles: () => void;
  /** A tool made a picture, a spreadsheet or the like. */
  refreshProduced: () => void;
  foldSummary: React.MutableRefObject<FoldSummary | null>;
  compact: (auto?: boolean) => Promise<boolean>;
  stopSummary: () => void;
  clearFoldNotice: () => void;
  /** How full the model's memory of this conversation is, 0 to 1. */
  contextUsage: () => number;
  atlasPorts: React.MutableRefObject<AtlasToolPorts>;
  search: (query: string, count?: number) => Promise<{ sources: WebSource[]; error?: string }>;
  tts: ReturnType<typeof useTTS>;
}

/**
 * The chat's turns: send, regenerate, edit, continue, resume, and the
 * verify-and-repair pass after a build.
 *
 * The turn itself runs in `lib/chat/session/` and keeps going if the user
 * leaves; what lives here is choosing which turn to run and wiring its
 * results back to the screen.
 */
export function useChatTurns(ctx: TurnContext) {
  const activeId = useChatStore((s) => s.activeId);
  const runKey = activeId ?? NO_CONVERSATION;
  const turnRunning = useChatRunStore((s) => runKey in s.running);
  /** Searching before the answer starts, for a model that cannot search itself. */
  const [searching, setSearching] = React.useState(false);
  const streaming = turnRunning;

  const [research, setResearch] = React.useState<ResearchView | null>(null);
  const [repair, setRepair] = React.useState<RepairState | null>(null);
  const [systemChars, setSystemChars] = React.useState(0);
  /** The conversation whose answer has ended, while what it made is still saved, tried out and mended. */
  const [settling, setSettling] = React.useState<string | null>(null);
  // Refs, not state: the loops that read them are already running when Stop is
  // pressed, and a state update would not reach them until a step later.
  const abortRef = React.useRef<AbortController | null>(null);
  const repairStopRef = React.useRef(false);
  const repairAbortRef = React.useRef<AbortController | null>(null);
  // Whether the turn was a build: the repair after it has the same budgets.
  const buildModeRef = React.useRef(false);

  // Everything here is per conversation.
  React.useEffect(() => {
    setResearch(null);
    setRepair(null);
  }, [activeId]);

  const c = ctx;
  const onScreenKey = () => useChatStore.getState().activeId ?? NO_CONVERSATION;
  /** As of now, not of the last render: two sends in one breath would both see that nothing runs. */
  const busy = () => isRunning(onScreenKey());
  /**
   * The conversation is taken from the moment of asking, not from the first
   * request: in between a second answer could start, and Stop had nothing to stop.
   */
  const take = (asstId = ""): AbortController => {
    const ctrl = new AbortController();
    useChatRunStore.getState().begin(onScreenKey(), asstId, ctrl, EMPTY_RUN_METERS);
    return ctrl;
  };
  /** Ended before the model was asked. */
  const letGo = (key: string, ctrl: AbortController) => useChatRunStore.getState().end(key, ctrl);
  /** Settings as they are now, not as they were in the render that captured them. */
  const live = () => useSettingsStore.getState();
  const post = (signal: AbortSignal): ChatPost => (body) =>
    // A free model that stays silent may be stood in for by another free one;
    // the reply says which one answered.
    postSSE<WireEvent>("/api/v1/router/chat", { freeSwap: true, ...body }, signal, c.keyHeaders);

  /** Research fan-out or a one-shot pre-search, for models that cannot search themselves. */
  async function maybeSearch(text: string, signal: AbortSignal): Promise<WebSource[] | undefined> {
    if (!text.trim()) return undefined;
    if (live().research && featureAllowed("deepResearch")) {
      setResearch({ rounds: [], done: false });
      const result = await runResearch(text, {
        plan: localPlanner(),
        search: async (q) => (await c.search(q, 5)).sources,
        signal,
        onProgress: (report) =>
          setResearch((p) => ({ rounds: [...(p?.rounds ?? []), report], done: false })),
      });
      setResearch({ rounds: result.rounds, done: true });
      return result.sources.length ? result.sources : undefined;
    }
    // A model that can call `web_search` itself decides when to search.
    if (!live().webSearch || shouldOfferTools(toolSupportFor(getModelById(c.activeModelId), c.toolSupport.negatives)) || !needsWeb(text)) return undefined;
    const { sources } = await c.search(text, 5);
    return sources.length ? sources : undefined;
  }

  /**
   * Search for a message that is already on screen, and attach what was found.
   * Null when the user pressed Stop or went to another conversation meanwhile:
   * there is no reply to start then.
   */
  async function searchFor(userId: string, text: string, run: AbortController): Promise<{ sources?: WebSource[] } | null> {
    if (run.signal.aborted) return null;
    const conversationId = useChatStore.getState().activeId;
    const ctrl = new AbortController();
    run.signal.addEventListener("abort", () => ctrl.abort(), { once: true });
    abortRef.current = ctrl;
    setSearching(true);
    try {
      const found = await Promise.race([
        maybeSearch(text, ctrl.signal).then((sources) => ({ sources })),
        // At once, not when the search under way has come back.
        new Promise<null>((resolve) => {
          ctrl.signal.addEventListener("abort", () => resolve(null), { once: true });
        }),
      ]);
      if (!found || useChatStore.getState().activeId !== conversationId) {
        setResearch(null);
        return null;
      }
      if (found.sources) {
        useChatStore.getState().patchMessage(userId, { sources: found.sources });
        await useChatStore.getState().persistMessage(userId);
      }
      return found;
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setSearching(false);
    }
  }

  /**
   * Stream a completion into an existing assistant node. History, prompt,
   * memory and search context come from the active path, so this powers
   * first-send, regenerate, edit, continue and resume alike.
   */
  async function streamInto(
    asstId: string,
    modelId: string,
    searchSources?: WebSource[],
    opts?: {
      /** The run this belongs to, when it was taken before there was a reply. */
      run?: AbortController;
      /** Try out what it made. On unless told otherwise. */
      verify?: boolean;
      /** Picking up a build that ran out of rounds; `count` spans the chain. */
      resume?: { count: number; instruction: string };
      /** The text of a cut-off attempt at this same reply, to carry on from. */
      continueFrom?: string;
      /** A closing instruction sent but never shown; see `PrepareTurnInput`. */
      followUp?: string;
      /** The answer will be read aloud. */
      voice?: boolean;
    },
  ) {
    const verify = opts?.verify ?? true;
    const resumeCount = opts?.resume?.count ?? 0;
    // Named once, here: everything after an await may run after the user has
    // switched conversation, and must file its results under this one.
    const conversationId = useChatStore.getState().activeId ?? "";
    // A reply that carries something on is part of work already agreed to.
    const planFirst = live().planMode && !opts?.resume && !opts?.continueFrom && !opts?.followUp && !opts?.voice;
    const titleAtStart = useChatStore
      .getState()
      .conversations.find((x) => x.id === conversationId)?.title;

    // Registered by conversation, outside React, so it keeps its state — and
    // keeps going — if the user switches conversation or leaves the page.
    const key = conversationId || NO_CONVERSATION;
    const ctrl = opts?.run ?? take(asstId);
    const runs = useChatRunStore.getState();
    const turn = await prepareTurn(
      {
        asstId,
        modelId,
        path: useChatStore.getState().messages,
        foldSummary: c.foldSummary.current,
        searchSources,
        planFirst,
        resumeInstruction: opts?.resume?.instruction,
        followUp: opts?.followUp,
        voice: opts?.voice,
        conversationId,
        settings: live(),
        memItems: c.memItems,
        memorySummary: c.memorySummary,
        incognito: c.incognito,
        project: c.project,
        connectors: c.connectors,
        skillCount: c.skillCount,
        openFile: c.openFile,
        toolSupport: c.toolSupport,
        now: Date.now(),
      },
      browserTurnPorts,
    ).catch((e: Error) => {
      useChatStore.getState().patchMessage(asstId, { content: `This could not be started: ${e.message}`, error: true });
      return null;
    });
    if (!turn || ctrl.signal.aborted) {
      letGo(key, ctrl);
      void useChatStore.getState().persistMessage(asstId);
      return;
    }
    const { buildMode, budget } = turn;
    buildModeRef.current = buildMode;
    setSystemChars(turn.system.length);

    runs.write(key, asstId, ctrl, {
      ...EMPTY_RUN_METERS,
      maxRounds: budget.limits.maxRounds,
      maxUsd: budget.limits.maxUsd,
    });
    const sink = createTurnSink(conversationId, asstId);
    const send = post(ctrl.signal);
    const env = await getRouteEnv().catch(() => null);
    const fallbackModels = (id: string) => fallbackModelsFor(id, env);

    const plan = planFirst
      ? createPlanGate({
          ask: (text) => ask(key, { kind: "plan", plan: text }, ctrl.signal),
          connectorReads: (name) => resolveTool(c.connectors, name)?.tool.annotations?.readOnlyHint === true,
          // As in Code: the yes ends plan mode, and the next message is an ordinary one.
          onApproved: () => live().set({ planMode: false }),
        })
      : undefined;
    const toolRunner = makeChatToolRunner({
      plan,
      modelId,
      conversationId,
      signal: ctrl.signal,
      turn,
      settings: live(),
      project: c.project,
      githubToken: c.githubKey || undefined,
      connectors: c.connectors,
      // Read at call time, so availability that resolves mid-turn is used.
      atlas: () => c.atlasPorts.current,
      search: c.search,
      fetchPage,
      post: send,
      costOf: (u) => paidUsd(modelId, u.promptTokens, u.completionTokens, u.imageTokens),
      fallbackModels,
      toolPolicy: () => useSettingsStore.getState().toolPolicy,
      requestApproval: (pending) => ask(key, { kind: "approval", pending }, ctrl.signal),
      host: {
        onToolProgress: (callId, chunk) => runs.appendProgress(key, callId, chunk),
        // The run waits here until the user answers, or Stop is pressed.
        askUser: ({ question, options }) => ask(key, { kind: "question", question, options }, ctrl.signal),
        onTodos: (todos) => sink.patch({ todos }),
        onWorkspaceChanged: c.refreshFiles,
        // Pinned to the turn that made it, where the user is looking.
        onBlobWritten: (file) => {
          c.refreshProduced();
          sink.patch({
            producedFiles: [
              ...(sink.current()?.producedFiles ?? []).filter((f) => f.path !== file.path),
              file,
            ],
          });
        },
      },
    });

    let failed = false;
    try {
      const result = await runChatTurn({
        asstId,
        modelId,
        conversationId,
        turn,
        resumeCount,
        ctrl,
        post: send,
        runTool: toolRunner.runTool,
        plan,
        trimTranscript: true,
        sink,
        fallbackModels,
        costOf: paidUsd,
        continueFrom: opts?.continueFrom,
        callbacks: {
          onMeters: (update) => runs.setMeters(key, update),
          onClock: (update) => runs.setClock(key, update),
          onFiles: c.refreshFiles,
          onKeyRequired: c.openKeyDialog,
          onToolsUnsupported: c.recordToolsUnsupported,
          onToolsViaText: c.recordToolsViaText,
          // Asked to research, an answer that cites nothing has to say so.
          onWarning: (warning) => live().research && sink.patch({ sourceNote: warning }),
          onComplete: (finalText) => {
            announce("Response complete");
            if (live().voiceAutoRead && finalText) c.tts.speak(asstId, finalText);
          },
        },
      });
      failed = !!result.failure;
      if (failed) holdQueue(key);
    } finally {
      setSettling(conversationId);
      runs.end(key, ctrl);
      sink.done();
    }
    // It may have used up part of the free allowance.
    refreshQuota();
    try {
      await settle({ asstId, modelId, conversationId, turn, reply: sink.current(), failed, titleAtStart, verify, resumeCount });
    } finally {
      setSettling((id) => (id === conversationId ? null : id));
    }
  }

  /** After an answer: keep what it made, name the chat, then try out what was built and mend it. */
  async function settle({
    asstId,
    modelId,
    conversationId,
    turn,
    reply,
    failed,
    titleAtStart,
    verify,
    resumeCount,
  }: {
    asstId: string;
    modelId: string;
    conversationId: string;
    turn: PreparedTurn;
    reply: ChatMessage | undefined;
    failed: boolean;
    titleAtStart: string | undefined;
    verify: boolean;
    resumeCount: number;
  }) {
    const finalText = reply?.content ?? "";
    const store = useChatStore.getState();
    const onScreen = store.activeId === conversationId;
    const nodes = Object.values(store.tree.nodes);
    // The tree is the on-screen conversation's, so a turn that ended in the
    // background is not titled (its first-line title stays).
    const firstExchange =
      onScreen &&
      turn.history.length === 1 &&
      nodes.filter((n) => n.role === "user").length === 1 &&
      nodes.filter((n) => n.role === "assistant").length === 1;
    const conv = store.conversations.find((x) => x.id === conversationId);
    const changed = await afterTurn(
      {
        convId: conversationId,
        asstId,
        modelId,
        finalText,
        files: reply && !reply.error ? filesInText(reply) : undefined,
        toolWrote: reply && toolFiles(partsOf(reply)),
        errored: failed || !!reply?.error,
        title: firstExchange ? { user: turn.lastUser?.content ?? "", titleAtStart } : null,
        index:
          live().memory && onScreen && conv
            ? {
                conversation: { id: conv.id, title: conv.title, updatedAt: conv.updatedAt },
                thread: store.messages,
              }
            : null,
      },
      {
        // Its own request, so Stop on the next turn cannot cut the title.
        post: post(AbortSignal.timeout(45_000)),
        currentTitle: (id) => useChatStore.getState().conversations.find((x) => x.id === id)?.title,
        rename: (id, title) => void useChatStore.getState().rename(id, title),
      },
    );
    // Also when none was kept: what was last seen of a write that failed is still on screen.
    c.refreshFiles();

    // Suggest what is worth remembering about the user. Only on screen, never
    // in incognito, and not when the user already said "remember …" this turn
    // (that was saved directly). Not awaited: it is a nicety after the answer.
    const userText = turn.lastUser?.content ?? "";
    if (
      live().memory &&
      !c.incognito &&
      onScreen &&
      !failed &&
      finalText.trim() &&
      !extractMemory(userText)
    ) {
      void proposeMemories(
        post(AbortSignal.timeout(45_000)),
        modelId,
        userText,
        finalText,
        c.memItems.map((m) => m.content),
      ).then((facts) => {
        const s = useChatStore.getState();
        if (!facts.length || !s.tree.nodes[asstId]) return;
        s.patchMessage(asstId, { memoryProposals: facts });
        void s.persistMessage(asstId);
      });
    }

    // Trying it out and mending it act on the conversation on screen, so a turn
    // that ended while the user was elsewhere stops here. They also run after
    // the run has ended, so Stop and the composer are live while they do. What
    // stopped halfway is not tried: its errors would say only that.
    if ((useChatStore.getState().activeId ?? "") !== conversationId) return;
    if (verify && changed.length && !failed && !reply?.truncated && !reply?.cutShort) await tryAndMend(asstId, modelId, changed);

    // Pick the build back up, if the user allowed it: only a round-cap stop,
    // and only up to `autoContinueRounds`, which defaults to 0.
    const ended = useChatStore.getState().tree.nodes[asstId];
    if (
      ended?.stopReason &&
      shouldAutoResume(ended.stopReason as StopReason, resumeCount, live().autoContinueRounds)
    ) {
      await continueTurn(asstId, modelId);
    }
  }

  /**
   * Resume a build that ran out of rounds: a new turn parented to the stopped
   * one, because two turns genuinely happened and the first one's work is real.
   */
  async function continueTurn(stoppedId: string, modelId?: string) {
    if (busy()) return;
    const node = useChatStore.getState().tree.nodes[stoppedId];
    const convId = useChatStore.getState().activeId;
    if (!node || !convId) return;
    const newId = uuid();
    const run = take(newId);
    // The ledger says where the build got to; it survives compaction.
    let instruction = "Continue the build from where it stopped.";
    try {
      instruction = resumeInstruction(await workspaceSnapshot(convId));
    } catch {
      /* fall back to the plain instruction; never block a resume on a read */
    }
    const model = modelId ?? node.model ?? c.activeModelId;
    await useChatStore.getState().addMessage(
      { id: newId, role: "assistant", content: "", model, parentId: stoppedId, createdAt: Date.now() },
      false,
    );
    await streamInto(newId, model, undefined, { run, resume: { count: (node.resumeCount ?? 0) + 1, instruction } });
  }

  /**
   * Pick up a reply that was cut off — the tab closed or the page reloaded
   * while it was being written.
   *
   * Plain text carries on in the same bubble, stitched onto what is there. One
   * that had written files carries on from those as a new turn. Anything else
   * (cut off in the middle of a tool) runs again, because a half-finished tool
   * round cannot be continued honestly.
   */
  async function resumeInterrupted(id: string) {
    if (busy()) return;
    const node = useChatStore.getState().tree.nodes[id];
    const convId = useChatStore.getState().activeId;
    if (!node || node.role !== "assistant" || !convId) return;
    const model = node.model ?? c.activeModelId;
    const ranTools = (node.toolCalls?.length ?? 0) > 0;
    if (!ranTools && node.content.trim() && !node.error) {
      await streamInto(id, model, undefined, { continueFrom: node.content });
      return;
    }
    if (toolFiles(partsOf(node)).length) {
      useChatStore.getState().patchMessage(id, { streamState: undefined });
      await continueTurn(id, model);
    } else {
      await regenerate(id, model);
    }
  }

  /**
   * Run what this turn made or changed, out of sight, and mend it if it is
   * broken. Silent when it works, never when it does not.
   */
  async function tryAndMend(asstId: string, modelId: string, changed: string[]) {
    if (!live().autoVerifyArtifacts) return;
    const convId = useChatStore.getState().activeId;
    if (!convId || typeof window === "undefined") return;

    // The page that changed. When only a part of one did, the one on screen.
    const page = entryPathOf(changed.filter((p) => isExecutable(fileKind(p).kind))) ?? c.openFile;
    // Straight from storage: they were written moments ago and React has not re-rendered.
    const snapshot = async (): Promise<VerifyTarget | null> =>
      verifyEntryOf(
        (await workspaceSnapshot(convId)).files.map((f) => {
          const path = toRelativePath(f.path);
          return { path, versions: [{ code: f.content, type: fileKind(path).kind }] };
        }),
        page,
      );
    let target: VerifyTarget | null = null;
    try {
      target = await snapshot();
    } catch {
      return; /* verification is additive */
    }
    if (!target) return;
    const entry = target.entry;

    // One guard for five races: a send, a regenerate, an edit, a sibling
    // switch and a conversation switch all move the leaf away from this turn.
    const guard = () => {
      const s = useChatStore.getState();
      if (repairStopRef.current || s.activeId !== convId) return true;
      return s.messages[s.messages.length - 1]?.id !== asstId;
    };
    const limits = repairLimitsFor(buildModeRef.current, {
      maxAttempts: live().autoRepairAttempts,
      maxUsd: live().artifactRepairMaxUsd,
    });

    repairStopRef.current = false;
    const { state } = await runArtifactRepair(entry, limits, {
      verify: async () => {
        const fresh = await snapshot();
        return fresh ? verifyArtifactInBrowser(fresh, window.location.origin) : null;
      },
      repairTurn: async (instruction) => {
        const ctrl = new AbortController();
        repairAbortRef.current = ctrl;
        try {
          return await runRepairTurn(
            {
              asstId,
              modelId,
              convId,
              entry,
              instruction,
              path: useChatStore.getState().messages,
              foldSummary: c.foldSummary.current,
              system: buildSystemPrompt({
                style: live().style,
                displayName: live().displayName,
                aboutYou: live().aboutYou,
                responseGuidance: live().responseGuidance,
                files: true,
                incognito: c.incognito,
              }),
              signal: ctrl.signal,
              turnActions: isEnabled("turnActions"),
            },
            {
              post: post(ctrl.signal),
              onFilesChanged: c.refreshFiles,
              patchMessage: useChatStore.getState().patchMessage,
              costOf: paidUsd,
            },
          );
        } finally {
          repairAbortRef.current = null;
        }
      },
      shouldStop: guard,
      onState: setRepair,
    });

    setRepair(state);
    if (state.status === "gave_up" && state.surviving.length) {
      // Its card shows how many, also when the pane is closed. What is Atlas's own fault is not a fault of the page.
      if (state.gaveUpBecause !== "unfixable") useChatStore.getState().patchMessage(asstId, { artifactErrors: state.surviving });
      announce(describeGiveUp(state));
    }
  }

  async function send(
    text: string,
    atts: Attachment[],
    sendOpts?: { voice?: boolean },
  ) {
    if ((!text.trim() && atts.length === 0) || busy()) return;
    c.stopSummary();

    if (c.needsKey(c.activeModelId)) {
      c.openKeyDialog();
      return;
    }

    // It has its id at once; only saving it takes time.
    const created = useChatStore.getState().ensureConversation(text || atts[0]?.name || "New chat", c.activeModelId, c.pendingProjectId);
    const run = take();
    const key = await created;
    c.clearPendingProject();

    if (live().memory) {
      const fact = extractMemory(text);
      if (fact) c.addMemory(fact, "auto");
    }

    // On screen first: research can take a minute, and the message must not
    // seem lost while it runs.
    const userId = uuid();
    await useChatStore.getState().addMessage(
      {
        id: userId,
        role: "user",
        content: text,
        attachments: atts.length ? atts : undefined,
        createdAt: Date.now(),
      },
      true,
    );
    const found = await searchFor(userId, text, run);
    if (!found) return letGo(key, run);
    const { sources } = found;

    // Compact between turns, never mid-turn: the user's message is recorded,
    // nothing is streaming, and the fold shows before the answer starts.
    if (
      shouldAutoCompact(
        c.contextUsage(),
        useChatStore.getState().messages,
        keepRecentFor(getModelById(c.activeModelId)?.contextWindow),
      )
    ) {
      await c.compact(true);
    }

    const asstId = uuid();
    await useChatStore.getState().addMessage(
      { id: asstId, role: "assistant", content: "", model: c.activeModelId, createdAt: Date.now() },
      false,
    );
    await streamInto(asstId, c.activeModelId, sources, { run, ...(sendOpts?.voice ? { voice: true, verify: false } : {}) });
  }

  /**
   * Hand an answer to another model for review. The review is a new reply
   * under the answer, so both stay readable and the thread can go on from
   * either; the answer itself is untouched.
   */
  async function secondOpinion(answerId: string, modelId: string) {
    if (busy()) return;
    const answer = useChatStore.getState().tree.nodes[answerId];
    if (!answer || answer.role !== "assistant") return;
    const newId = uuid();
    const run = take(newId);
    await useChatStore.getState().addMessage(
      {
        id: newId,
        role: "assistant",
        content: "",
        model: modelId,
        parentId: answerId,
        secondOpinionOf: answerId,
        createdAt: Date.now(),
      },
      false,
    );
    await streamInto(newId, modelId, undefined, { run, verify: false, followUp: SECOND_OPINION_INSTRUCTION });
  }

  /** Answer again, beside the first answer. Given the question itself, answer that: nothing came back the last time. */
  async function regenerate(id: string, modelId?: string) {
    if (busy()) return;
    const node = useChatStore.getState().tree.nodes[id];
    if (!node) return;
    const model = modelId ?? node.model ?? c.activeModelId;
    const newId = uuid();
    const run = take(newId);
    await useChatStore.getState().addMessage(
      { id: newId, role: "assistant", content: "", model, parentId: node.role === "user" ? node.id : (node.parentId ?? null), createdAt: Date.now() },
      false,
    );
    await streamInto(newId, model, undefined, { run });
  }

  async function editUser(userId: string, newText: string) {
    if (busy() || !newText.trim()) return;
    const store = useChatStore.getState();
    const u = store.tree.nodes[userId];
    if (!u) return;
    // Branching from a folded turn would answer a question whose context had
    // been summarised away, so unfold the line back to the root first.
    const all = store.messages;
    if (all.some((m) => m.folded)) {
      const toUnfold = ancestorsOf(all, userId).filter((id) => all.find((m) => m.id === id)?.folded);
      if (toUnfold.length) await store.foldMessages(toUnfold, false);
      c.clearFoldNotice();
    }
    const u2: ChatMessage = {
      id: uuid(),
      role: "user",
      content: newText,
      attachments: u.attachments,
      parentId: u.parentId ?? null,
      createdAt: Date.now(),
    };
    const key = onScreenKey();
    const run = take();
    await useChatStore.getState().addMessage(u2, true);
    const found = await searchFor(u2.id, newText, run);
    if (!found) return letGo(key, run);
    const asstId = uuid();
    await useChatStore.getState().addMessage(
      { id: asstId, role: "assistant", content: "", model: c.activeModelId, parentId: u2.id, createdAt: Date.now() },
      false,
    );
    await streamInto(asstId, c.activeModelId, found.sources, { run });
  }

  /**
   * Stop what is running for the conversation on screen. `keepTurn` is for
   * leaving it: the turn carries on in the background, with whatever it is
   * waiting for the person to answer, while the side jobs around it (a search,
   * a repair round, the fold summariser) belong to the screen and stop with it.
   */
  function stop(opts?: { keepTurn?: boolean }) {
    abortRef.current?.abort();
    if (!opts?.keepTurn) {
      const key = onScreenKey();
      holdQueue(key);
      stopRun(key);
    }
    repairStopRef.current = true;
    repairAbortRef.current?.abort();
    c.stopSummary();
    setSearching(false);
  }

  return {
    streaming,
    /** The same, as of now: for a callback that fires between two renders. */
    busy,
    runKey,
    turnRunning,
    searching,
    systemChars,
    settling: settling === activeId && activeId !== null,
    research,
    setResearch,
    repair,
    setRepair,
    send,
    regenerate,
    secondOpinion,
    editUser,
    continueTurn,
    resumeInterrupted,
    stop,
  };
}

/** What the reviewing model is asked to do. Sent, never shown. */
export const SECOND_OPINION_INSTRUCTION =
  "Give a second opinion on the previous assistant answer, which another model wrote. " +
  "Check it for factual errors, missing considerations and weak reasoning. Say plainly " +
  "where you agree and where you disagree, and why. Where you disagree, give the corrected " +
  "or better answer. Be concise, and do not repeat the parts that are right.";

/** Read one page through the guarded server route. Never throws. */
async function fetchPage(url: string): Promise<FetchedPage | { error: string }> {
  try {
    const res = await fetch("/api/v1/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const j = (await res.json()) as Partial<FetchedPage> & { error?: string };
    if (!res.ok || j.error) return { error: j.error ?? `The fetch failed (${res.status}).` };
    return {
      url: j.url ?? url,
      title: j.title ?? "",
      content: j.content ?? "",
      contentType: j.contentType,
      truncated: j.truncated,
    };
  } catch {
    return { error: "The fetch request did not complete." };
  }
}

/** Whether `modelId` would need a key the user has not given. */
export function needsKeyFor(modelId: string, hasKey: boolean, servePaid: boolean): boolean {
  const target = getModelById(modelId);
  return !!target && modelAccess(target) === "byok" && !hasKey && !servePaid;
}
