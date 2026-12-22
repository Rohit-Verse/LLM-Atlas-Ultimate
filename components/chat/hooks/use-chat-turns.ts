"use client";

import * as React from "react";
import type { ArtifactFile } from "@/components/chat/artifact-panel";
import { getModelById, modelAccess } from "@/lib/catalog";
import { abortPlan, approvePlan, createPlan, declinedToPlan, isFinalStep, parsePlan, planPrompt, shouldPlan, stepPrompt, type ChatPlan } from "@/lib/agent/plan";
import { runPlanSteps } from "@/lib/agent/run";
import { detectBuildIntent } from "@/lib/chat/agentic";
import { DEFAULT_PATH, listArtifactsForConversation, listVersions, recordVersion, renameArtifact, softDeleteArtifact } from "@/lib/chat/artifact-repo";
import { kindAndLangForPath } from "@/lib/chat/artifact-extract";
import { verifyEntryOf, type VerifyTarget } from "@/lib/chat/artifact-doc";
import { describeGiveUp, repairLimitsFor, type RepairState } from "@/lib/chat/artifact-repair";
import { runArtifactRepair } from "@/lib/chat/artifact-repair-run";
import { verifyArtifactInBrowser } from "@/lib/chat/artifact-verify-browser";
import type { StopReason } from "@/lib/chat/build-budget";
import { ancestorsOf, keepRecentFor, shouldAutoCompact, type FoldSummary } from "@/lib/chat/compact";
import { messageCostUsd } from "@/lib/chat/cost";
import { extractMemory } from "@/lib/chat/memory";
import { resumeInstruction, shouldAutoResume } from "@/lib/chat/resume";
import { afterTurn } from "@/lib/chat/session/after-turn";
import { proposeMemories } from "@/lib/chat/session/memory-proposals";
import { browserTurnPorts } from "@/lib/chat/session/browser-ports";
import { prepareTurn, type ProjectSnapshot } from "@/lib/chat/session/prepare-turn";
import { runRepairTurn } from "@/lib/chat/session/repair-turn";
import { EMPTY_RUN_METERS, NO_CONVERSATION, stopRun, useChatRunStore } from "@/lib/chat/session/run-store";
import { runChatTurnWithRetry } from "@/lib/chat/session/run-turn";
import { makeChatToolRunner, type ChatPost } from "@/lib/chat/session/tool-runner";
import { createTurnSink } from "@/lib/chat/session/turn-sink";
import { shouldOfferTools, toolSupportFor } from "@/lib/chat/tool-support";
import type { FetchedPage } from "@/lib/chat/tools";
import type { WireEvent } from "@/lib/agent-core/loop";
import { uuid, type Attachment, type ChatMessage, type WebSource } from "@/lib/chat/types";
import { workspaceSnapshot } from "@/lib/chat/workspace/repo";
import type { WorkspaceSnapshot } from "@/lib/chat/workspace/types";
import type { useTTS } from "@/lib/hooks/use-speech";
import type { PendingApproval } from "@/lib/mcp/approval";
import type { Connector } from "@/lib/mcp/registry";
import { describeRun, runResearch, type RoundReport } from "@/lib/research/run";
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
  summary?: string;
  warning?: string | null;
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
  requestApproval: (p: PendingApproval) => Promise<boolean>;
  openArtifact: { path: string; artifact: ArtifactFile["versions"][number] } | null;
  artifactFiles: ArtifactFile[];
  workspaceSnap: WorkspaceSnapshot;
  bumpArtifacts: () => void;
  bumpWorkspace: () => void;
  bumpBlobs: () => void;
  selectPath: (path: string | null) => void;
  openRail: () => void;
  railNewTurn: () => void;
  foldSummary: React.MutableRefObject<FoldSummary | null>;
  compact: (auto?: boolean) => Promise<boolean>;
  stopSummary: () => void;
  clearFoldNotice: () => void;
  contextUsage: number;
  atlasPorts: React.MutableRefObject<AtlasToolPorts>;
  search: (query: string, count?: number) => Promise<{ sources: WebSource[]; error?: string }>;
  tts: ReturnType<typeof useTTS>;
  /** The composer is cleared once a send is accepted. */
  clearComposer: () => void;
}

/**
 * The chat's turns: send, regenerate, edit, continue, resume, plan steps, and
 * the verify-and-repair pass after a build.
 *
 * The turn itself runs in `lib/chat/session/` and keeps going if the user
 * leaves; what lives here is choosing which turn to run and wiring its
 * results back to the screen.
 */
export function useChatTurns(ctx: TurnContext) {
  const activeId = useChatStore((s) => s.activeId);
  const runKey = activeId ?? NO_CONVERSATION;
  const turnRunning = useChatRunStore((s) => runKey in s.running);
  // Side jobs that are not a turn (drafting a plan) still mark themselves busy.
  const [helperBusy, setHelperBusy] = React.useState(false);
  const streaming = helperBusy || turnRunning;

  const [plan, setPlan] = React.useState<ChatPlan | null>(null);
  const [research, setResearch] = React.useState<ResearchView | null>(null);
  const [repair, setRepair] = React.useState<RepairState | null>(null);
  /** Set for the whole turn when detection, not the user, chose build mode. */
  const [autoBuildTurn, setAutoBuildTurn] = React.useState<{
    conversationId: string;
    reasons: string[];
  } | null>(null);
  /** The send held back by the one-time auto-build consent dialog. */
  const [consent, setConsent] = React.useState<{ text: string; attachments: Attachment[] } | null>(
    null,
  );
  const [systemChars, setSystemChars] = React.useState(0);
  /**
   * A question the model put to the user (`ask_user`), with the promise its
   * tool call is parked on. Keyed by conversation, so it is shown only there.
   */
  const [question, setQuestion] = React.useState<PendingQuestion | null>(null);
  const questionRef = React.useRef<PendingQuestion | null>(null);
  questionRef.current = question;

  /** Answer the open question. Empty means "no answer"; the model decides. */
  const answerQuestion = React.useCallback((answer: string) => {
    const q = questionRef.current;
    if (!q) return;
    setQuestion(null);
    q.resolve(answer);
  }, []);

  // Refs, not state: the loops that read them are already running when Stop is
  // pressed, and a state update would not reach them until a step later.
  const abortRef = React.useRef<AbortController | null>(null);
  const planStopRef = React.useRef(false);
  const repairStopRef = React.useRef(false);
  const repairAbortRef = React.useRef<AbortController | null>(null);
  // Whether the turn that produced the artifact was a build: the repair phase
  // outlives it and must inherit the same budgets.
  const buildModeRef = React.useRef(false);

  // Everything here is per conversation.
  React.useEffect(() => {
    setResearch(null);
    setAutoBuildTurn(null);
    setRepair(null);
  }, [activeId]);

  const c = ctx;
  /**
   * Settings as they are now, not as they were when this render captured them.
   * The consent dialog's "Just answer" switches the mode and re-sends in the
   * same breath; a captured copy still said Auto, so the turn ran as a build.
   */
  const live = () => useSettingsStore.getState();
  const post = (signal: AbortSignal): ChatPost => (body) =>
    postSSE<WireEvent>("/api/v1/router/chat", body, signal, c.keyHeaders);

  /** Research fan-out or a one-shot pre-search, for models that cannot search themselves. */
  async function maybeSearch(text: string): Promise<WebSource[] | undefined> {
    if (!text.trim()) return undefined;
    if (live().research) {
      setResearch({ rounds: [], done: false });
      const result = await runResearch(text, {
        plan: localPlanner(),
        search: async (q) => (await c.search(q, 5)).sources,
        signal: abortRef.current?.signal,
        onProgress: (report) =>
          setResearch((p) => ({ rounds: [...(p?.rounds ?? []), report], done: false })),
      });
      setResearch({ rounds: result.rounds, done: true, summary: describeRun(result) });
      return result.sources.length ? result.sources : undefined;
    }
    if (!live().webSearch) return undefined;
    // A model that can call `web_search` itself decides when to search.
    if (shouldOfferTools(toolSupportFor(getModelById(c.activeModelId), c.toolSupport.negatives)))
      return undefined;
    const { sources } = await c.search(text, 5);
    return sources.length ? sources : undefined;
  }

  /**
   * Stream a completion into an existing assistant node. History, prompt,
   * memory and search context come from the active path, so this powers
   * first-send, regenerate, edit, continue, resume and plan steps alike.
   */
  async function streamInto(
    asstId: string,
    modelId: string,
    searchSources?: WebSource[],
    /** A plan step, framed for execution. Rides on the system prompt. */
    stepInstruction?: string,
    opts?: {
      /** Verify the artifact afterwards. Off for intermediate plan steps. */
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
    const verify = opts?.verify ?? !stepInstruction;
    const resumeCount = opts?.resume?.count ?? 0;
    // Named once, here: everything after an await may run after the user has
    // switched conversation, and must file its results under this one.
    const conversationId = useChatStore.getState().activeId ?? "";
    const titleAtStart = useChatStore
      .getState()
      .conversations.find((x) => x.id === conversationId)?.title;

    const turn = await prepareTurn(
      {
        asstId,
        modelId,
        path: useChatStore.getState().messages,
        foldSummary: c.foldSummary.current,
        searchSources,
        stepInstruction,
        resumeInstruction: opts?.resume?.instruction,
        followUp: opts?.followUp,
        voice: opts?.voice,
        conversationId,
        // Read fresh: "Just answer" sets the override and re-runs at once.
        agenticOverride: conversationId
          ? (useChatStore.getState().agenticOverrides[conversationId] ?? null)
          : null,
        settings: live(),
        memItems: c.memItems,
        memorySummary: c.memorySummary,
        incognito: c.incognito,
        project: c.project,
        connectors: c.connectors,
        skillCount: c.skillCount,
        openArtifact: c.openArtifact,
        artifactFiles: c.artifactFiles,
        toolSupport: c.toolSupport,
        now: Date.now(),
      },
      browserTurnPorts,
    );
    const { buildMode, budget } = turn;
    buildModeRef.current = buildMode;
    // A mode the user did not ask for never runs unannounced.
    setAutoBuildTurn(turn.autoBuild ? { conversationId, reasons: turn.autoBuild.reasons } : null);
    setSystemChars(turn.system.length);
    const openArtifact = c.openArtifact?.artifact ?? null;
    const openArtifactPath = c.openArtifact?.path;

    // Registered by conversation, outside React, so it keeps its state — and
    // keeps going — if the user switches conversation or leaves the page.
    const key = conversationId || NO_CONVERSATION;
    const ctrl = new AbortController();
    const runs = useChatRunStore.getState();
    runs.begin(key, asstId, ctrl, {
      ...EMPTY_RUN_METERS,
      maxRounds: budget.limits.maxRounds,
      maxUsd: budget.limits.maxUsd,
    });
    // Before the first round: the meters' disclosure is worth nothing later.
    if (buildMode) c.openRail();
    const sink = createTurnSink(conversationId, asstId);
    const send = post(ctrl.signal);

    const toolRunner = makeChatToolRunner({
      modelId,
      conversationId,
      signal: ctrl.signal,
      turn,
      openArtifact: openArtifact
        ? {
            code: openArtifact.code,
            title: openArtifact.title,
            lang: openArtifact.lang,
            path: openArtifactPath ?? DEFAULT_PATH,
          }
        : null,
      settings: live(),
      project: c.project,
      githubToken: c.githubKey || undefined,
      connectors: c.connectors,
      // Read at call time, so availability that resolves mid-turn is used.
      atlas: () => c.atlasPorts.current,
      search: c.search,
      fetchPage,
      post: send,
      costOf: (u) => messageCostUsd(modelId, u.promptTokens, u.completionTokens, u.imageTokens),
      toolPolicy: () => useSettingsStore.getState().toolPolicy,
      requestApproval: c.requestApproval,
      host: {
        onToolProgress: (callId, chunk) => runs.appendProgress(key, callId, chunk),
        // The run waits here until the user answers, or Stop is pressed.
        askUser: ({ question: text, options }) =>
          new Promise<string>((resolve) => {
            const settle = (answer: string) => {
              ctrl.signal.removeEventListener("abort", onAbort);
              resolve(answer);
            };
            const onAbort = () => {
              setQuestion((q) => (q?.asstId === asstId ? null : q));
              settle("");
            };
            ctrl.signal.addEventListener("abort", onAbort, { once: true });
            // A question already open is answered "" rather than stacked: two
            // cards would make it ambiguous which one a reply answers.
            questionRef.current?.resolve("");
            setQuestion({ conversationId, asstId, question: text, options, resolve: settle });
          }),
        onTodos: (todos) => sink.patch({ todos }),
        onWorkspaceChanged: c.bumpWorkspace,
        // Pinned to the turn that made it, where the user is looking.
        onBlobWritten: (file) => {
          c.bumpBlobs();
          sink.patch({
            producedFiles: [
              ...(sink.current()?.producedFiles ?? []).filter((f) => f.path !== file.path),
              file,
            ],
          });
        },
        writeArtifact: async (code, path) => {
          if (!conversationId || !openArtifact) return;
          // A named path may be an existing file of the build or a new one;
          // a new `styles.css` beside an HTML page must not inherit "html".
          const target = path ?? openArtifactPath;
          const sibling = target ? c.artifactFiles.find((f) => f.path === target) : undefined;
          const from = sibling?.versions[sibling.versions.length - 1];
          await recordVersion({
            conversationId,
            path: target,
            kind: from?.type ?? (path ? kindAndLangForPath(path).kind : openArtifact.type),
            lang: from?.lang ?? (path ? kindAndLangForPath(path).lang : openArtifact.lang),
            title: from?.title ?? path ?? openArtifact.title,
            code,
          });
          c.bumpArtifacts();
          c.openRail();
        },
        moveArtifact: async (from, to) => {
          if (!conversationId) return { ok: false as const, reason: "unavailable" as const };
          const result = to
            ? await renameArtifact(conversationId, from, to)
            : await softDeleteArtifact(conversationId, from);
          if (result.ok) {
            c.selectPath(to ?? null);
            c.bumpArtifacts();
          }
          return result.ok ? { ok: true as const } : { ok: false as const, reason: result.reason };
        },
      },
    });

    let failed = false;
    try {
      const result = await runChatTurnWithRetry(
        {
          asstId,
          modelId,
          conversationId,
          turn,
          resumeCount,
          ctrl,
          post: send,
          runTool: toolRunner.runTool,
          trimTranscript: true,
          sink,
          continueFrom: opts?.continueFrom,
          callbacks: {
            onMeters: (update) => runs.setMeters(key, update),
            onClock: (update) => runs.setClock(key, update),
            onKeyRequired: c.openKeyDialog,
            onToolsUnsupported: () => c.recordToolsUnsupported(modelId),
            onToolsViaText: () => c.recordToolsViaText(modelId),
            onWorkspaceChanged: c.bumpWorkspace,
            onWarning: (warning) => setResearch((p) => (p ? { ...p, warning } : p)),
            onComplete: (finalText) => {
              announce("Response complete");
              if (live().voiceAutoRead && finalText) c.tts.speak(asstId, finalText);
            },
          },
        },
        {
          onRetry: (attempt, max, until) =>
            runs.setMeters(key, (m) => ({
              ...m,
              retry: attempt ? { attempt, max, until } : undefined,
            })),
        },
      );
      failed = !!result.failure;
    } finally {
      runs.end(key, ctrl);
      sink.done();
    }

    const finalText = sink.current()?.content ?? "";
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
    await afterTurn(
      {
        convId: conversationId,
        asstId,
        modelId,
        finalText,
        errored: failed || !!sink.current()?.error,
        buildMode,
        buildStores: turn.buildStores,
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
        post: (body) =>
          postSSE<WireEvent>("/api/v1/router/chat", body, AbortSignal.timeout(45_000), c.keyHeaders),
        currentTitle: (id) => useChatStore.getState().conversations.find((x) => x.id === id)?.title,
        rename: (id, title) => void useChatStore.getState().rename(id, title),
        onArtifactChanged: c.bumpArtifacts,
        onWorkspaceChanged: c.bumpWorkspace,
      },
    );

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
        (body) =>
          postSSE<WireEvent>("/api/v1/router/chat", body, AbortSignal.timeout(45_000), c.keyHeaders),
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

    // Verification and repair act on the conversation on screen, so a turn
    // that ended while the user was elsewhere stops here. They also run after
    // the run has ended, so Stop and the composer are live while they do.
    if ((useChatStore.getState().activeId ?? "") !== conversationId) return;
    if (verify) await maybeVerifyAndRepair(asstId, modelId);

    // Pick the build back up, if the user allowed it: only a round-cap stop,
    // and only up to `autoContinueRounds`, which defaults to 0.
    const stopped = useChatStore.getState().tree.nodes[asstId];
    if (
      stopped?.stopReason &&
      shouldAutoResume(stopped.stopReason as StopReason, resumeCount, live().autoContinueRounds)
    ) {
      await continueTurn(asstId, modelId);
    }
  }

  /**
   * Resume a build that ran out of rounds: a new turn parented to the stopped
   * one, because two turns genuinely happened and the first one's work is real.
   */
  async function continueTurn(stoppedId: string, modelId?: string) {
    if (streaming) return;
    const node = useChatStore.getState().tree.nodes[stoppedId];
    const convId = useChatStore.getState().activeId;
    if (!node || !convId) return;
    // The ledger says where the build got to; it survives compaction.
    let instruction = "Continue the build from where it stopped.";
    try {
      instruction = resumeInstruction(await workspaceSnapshot(convId));
    } catch {
      /* fall back to the plain instruction; never block a resume on a read */
    }
    const model = modelId ?? node.model ?? c.activeModelId;
    const newId = uuid();
    await useChatStore.getState().addMessage(
      { id: newId, role: "assistant", content: "", model, parentId: stoppedId, createdAt: Date.now() },
      false,
    );
    await streamInto(newId, model, undefined, undefined, {
      resume: { count: (node.resumeCount ?? 0) + 1, instruction },
    });
  }

  /**
   * Pick up a reply that was cut off — the tab closed or the page reloaded
   * while it was being written.
   *
   * Plain text carries on in the same bubble, stitched onto what is there. A
   * build carries on from its workspace ledger as a new turn. Anything else
   * (a reply cut off mid-tool) runs again, because a half-finished tool round
   * cannot be continued honestly.
   */
  async function resumeInterrupted(id: string) {
    if (streaming) return;
    const node = useChatStore.getState().tree.nodes[id];
    const convId = useChatStore.getState().activeId;
    if (!node || node.role !== "assistant" || !convId) return;
    const model = node.model ?? c.activeModelId;
    const ranTools = (node.toolCalls?.length ?? 0) > 0;
    if (!ranTools && node.content.trim() && !node.error) {
      await streamInto(id, model, undefined, undefined, { continueFrom: node.content });
      return;
    }
    let files = 0;
    try {
      files = (await workspaceSnapshot(convId)).files.length;
    } catch {
      /* treat as no build */
    }
    if (files > 0) {
      useChatStore.getState().patchMessage(id, { streamState: undefined });
      await continueTurn(id, model);
    } else {
      await regenerate(id, model);
    }
  }

  /**
   * Run the artifact this turn produced, and fix it if it is broken. Silent on
   * success; never silent on failure.
   */
  async function maybeVerifyAndRepair(asstId: string, modelId: string) {
    if (!live().autoVerifyArtifacts) return;
    const convId = useChatStore.getState().activeId;
    if (!convId || typeof window === "undefined") return;

    // Straight from storage: the versions were written moments ago and React
    // has not re-rendered.
    const snapshot = async (): Promise<VerifyTarget | null> => {
      const stored = await listArtifactsForConversation(convId);
      const withVersions = await Promise.all(
        stored.map(async (a) => ({
          path: a.path ?? DEFAULT_PATH,
          versions: (await listVersions(a.id)).map((v) => ({ code: v.code, type: v.kind })),
        })),
      );
      return verifyEntryOf(withVersions);
    };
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
                buildMode: buildModeRef.current,
                incognito: c.incognito,
              }),
              signal: ctrl.signal,
              turnActions: isEnabled("turnActions"),
            },
            {
              post: post(ctrl.signal),
              onArtifactChanged: c.bumpArtifacts,
              onSelectPath: c.selectPath,
              patchMessage: useChatStore.getState().patchMessage,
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
      // The transcript card can show a count without the panel being open.
      useChatStore.getState().patchMessage(asstId, { artifactErrors: state.surviving });
      announce(describeGiveUp(state));
    }
  }

  /**
   * Ask the model for a numbered plan: one plain completion with no tools.
   * Null whenever there is nothing worth approving, and the caller then
   * answers normally, so plan mode never turns a question into a dead end.
   */
  async function draftPlan(goal: string, modelId: string): Promise<ChatPlan | null> {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let raw = "";
    let failed = false;
    setHelperBusy(true);
    try {
      for await (const ev of post(ctrl.signal)({
        modelId,
        messages: [{ role: "user", content: planPrompt(goal) }],
      })) {
        if (ev.type === "delta") raw += ev.text;
        else if (ev.type === "error") failed = true;
      }
    } catch {
      failed = true;
    } finally {
      setHelperBusy(false);
      abortRef.current = null;
    }
    if (failed || declinedToPlan(raw)) return null;
    const steps = parsePlan(raw);
    return shouldPlan(steps) ? createPlan(uuid(), goal, steps) : null;
  }

  /** Run an approved plan, one step per assistant turn. */
  function approvePlanNow() {
    if (!plan || plan.status !== "draft") return;
    const approved = approvePlan(plan);
    setPlan(approved);
    planStopRef.current = false;
    void runPlanSteps(approved, {
      onPlan: setPlan,
      shouldStop: () => planStopRef.current,
      runStep: async (current, step) => {
        const asstId = uuid();
        await useChatStore.getState().addMessage(
          { id: asstId, role: "assistant", content: "", model: c.activeModelId, createdAt: Date.now() },
          false,
        );
        // Verified once, at the last step: an intermediate step legitimately
        // leaves the page half-built.
        await streamInto(asstId, c.activeModelId, undefined, stepPrompt(current, step), {
          verify: isFinalStep(current, step.id),
        });
        return { error: !!useChatStore.getState().tree.nodes[asstId]?.error };
      },
    });
  }

  function stopPlan() {
    planStopRef.current = true;
    abortRef.current?.abort();
    setPlan((p) => (p ? abortPlan(p) : p));
  }

  async function send(
    text: string,
    atts: Attachment[],
    sendOpts?: {
      voice?: boolean;
      /**
       * Build or not for this conversation, decided before it existed (the
       * consent dialog on a new chat's first message). Applied once it does.
       */
      buildOverride?: boolean;
    },
  ) {
    if ((!text.trim() && atts.length === 0) || streaming) return;
    c.stopSummary();

    // The one-time consent gate for auto-build, read from the store because
    // `decideAutoBuild` writes the decision and re-sends at once.
    const now = live();
    if (now.agenticMode === "auto" && !now.seenAutoBuild) {
      const current = useChatStore.getState().activeId;
      const intent = detectBuildIntent({
        text,
        attachments: atts.map((a) => ({ kind: a.kind, name: a.name })),
        workspaceFileCount: c.workspaceSnap.files.length,
        hasOpenArtifact: !!c.openArtifact,
      });
      if (
        intent.verdict === "build" &&
        (!current || useChatStore.getState().agenticOverrides[current] == null)
      ) {
        setConsent({ text, attachments: atts });
        return;
      }
    }

    if (c.needsKey(c.activeModelId)) {
      c.openKeyDialog();
      return;
    }

    c.clearComposer();
    c.railNewTurn();
    const store = useChatStore.getState();
    await store.ensureConversation(text || atts[0]?.name || "New chat", c.activeModelId, c.pendingProjectId);
    c.clearPendingProject();
    if (sendOpts?.buildOverride !== undefined) {
      const id = useChatStore.getState().activeId;
      if (id) useChatStore.getState().setAgenticOverride(id, sendOpts.buildOverride);
    }

    if (live().memory) {
      const fact = extractMemory(text);
      if (fact) c.addMemory(fact, "auto");
    }

    const sources = await maybeSearch(text);
    await useChatStore.getState().addMessage(
      {
        id: uuid(),
        role: "user",
        content: text,
        attachments: atts.length ? atts : undefined,
        sources,
        createdAt: Date.now(),
      },
      true,
    );

    // Compact between turns, never mid-turn: the user's message is recorded,
    // nothing is streaming, and the fold shows before the answer starts.
    if (
      shouldAutoCompact(
        c.contextUsage,
        useChatStore.getState().messages,
        keepRecentFor(getModelById(c.activeModelId)?.contextWindow),
      )
    ) {
      await c.compact(true);
    }

    // Plan mode: draft and stop; nothing runs on a plan the user has not seen.
    if (live().planMode && text.trim()) {
      const drafted = await draftPlan(text, c.activeModelId);
      if (drafted) {
        setPlan(drafted);
        return;
      }
      setPlan(null);
    }

    const asstId = uuid();
    await useChatStore.getState().addMessage(
      { id: asstId, role: "assistant", content: "", model: c.activeModelId, createdAt: Date.now() },
      false,
    );
    await streamInto(asstId, c.activeModelId, sources, undefined, {
      ...(sendOpts?.voice ? { voice: true, verify: false } : {}),
    });
  }

  /**
   * Hand an answer to another model for review. The review is a new reply
   * under the answer, so both stay readable and the thread can go on from
   * either; the answer itself is untouched.
   */
  async function secondOpinion(answerId: string, modelId: string) {
    if (streaming) return;
    const answer = useChatStore.getState().tree.nodes[answerId];
    if (!answer || answer.role !== "assistant") return;
    const newId = uuid();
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
    await streamInto(newId, modelId, undefined, undefined, {
      verify: false,
      followUp: SECOND_OPINION_INSTRUCTION,
    });
  }

  async function regenerate(asstId: string, modelId?: string) {
    if (streaming) return;
    const node = useChatStore.getState().tree.nodes[asstId];
    if (!node) return;
    const model = modelId ?? node.model ?? c.activeModelId;
    const newId = uuid();
    await useChatStore.getState().addMessage(
      { id: newId, role: "assistant", content: "", model, parentId: node.parentId ?? null, createdAt: Date.now() },
      false,
    );
    await streamInto(newId, model);
  }

  async function editUser(userId: string, newText: string) {
    if (streaming || !newText.trim()) return;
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
    const sources = await maybeSearch(newText);
    const u2: ChatMessage = {
      id: uuid(),
      role: "user",
      content: newText,
      attachments: u.attachments,
      sources,
      parentId: u.parentId ?? null,
      createdAt: Date.now(),
    };
    await useChatStore.getState().addMessage(u2, true);
    const asstId = uuid();
    await useChatStore.getState().addMessage(
      { id: asstId, role: "assistant", content: "", model: c.activeModelId, parentId: u2.id, createdAt: Date.now() },
      false,
    );
    await streamInto(asstId, c.activeModelId, sources);
  }

  /**
   * Stop what is running for the conversation on screen. `keepTurn` is for
   * leaving it: the turn carries on in the background, while the side jobs
   * around it (a plan's next step, a repair round, the fold summariser) belong
   * to the screen and stop with it.
   */
  function stop(opts?: { keepTurn?: boolean }) {
    // Leaving a question open while switching away keeps it for when the user
    // comes back; Stop means nobody will answer it.
    if (!opts?.keepTurn) answerQuestion("");
    planStopRef.current = true;
    abortRef.current?.abort();
    if (!opts?.keepTurn) stopRun(useChatStore.getState().activeId ?? NO_CONVERSATION);
    repairStopRef.current = true;
    repairAbortRef.current?.abort();
    c.stopSummary();
    setHelperBusy(false);
  }

  /** Resolve the one-time auto-build consent dialog and run the held message. */
  async function decideAutoBuild({
    mode,
    proceed,
  }: {
    mode: "off" | "auto" | "always";
    proceed: boolean;
  }) {
    const held = consent;
    setConsent(null);
    useSettingsStore.getState().set({ agenticMode: mode, seenAutoBuild: true });
    if (!held) return;
    // A refusal answers the message as ordinary chat rather than dropping it.
    // Passed into the send rather than set here: on a new chat there is no
    // conversation yet to set it on, and the choice used to be lost.
    await send(held.text, held.attachments, !proceed && mode !== "off" ? { buildOverride: false } : undefined);
  }

  return {
    streaming,
    runKey,
    turnRunning,
    systemChars,
    plan,
    setPlan,
    research,
    setResearch,
    repair,
    setRepair,
    autoBuildTurn,
    setAutoBuildTurn,
    consentOpen: !!consent,
    decideAutoBuild,
    send,
    regenerate,
    secondOpinion,
    editUser,
    continueTurn,
    resumeInterrupted,
    approvePlan: approvePlanNow,
    stopPlan,
    stop,
    /** The model's open question for the conversation on screen, if any. */
    question: question && question.conversationId === (activeId ?? "") ? question : null,
    answerQuestion,
  };
}

/** What the reviewing model is asked to do. Sent, never shown. */
export const SECOND_OPINION_INSTRUCTION =
  "Give a second opinion on the previous assistant answer, which another model wrote. " +
  "Check it for factual errors, missing considerations and weak reasoning. Say plainly " +
  "where you agree and where you disagree, and why. Where you disagree, give the corrected " +
  "or better answer. Be concise, and do not repeat the parts that are right.";

export interface PendingQuestion {
  conversationId: string;
  asstId: string;
  question: string;
  options?: string[];
  resolve: (answer: string) => void;
}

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
