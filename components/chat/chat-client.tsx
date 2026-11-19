"use client";

/**
 * The chat page: it assembles the pieces and wires them together.
 *
 * What each piece does lives with it:
 *   - turns (send, regenerate, edit, resume, plans, repair) → `hooks/use-chat-turns.ts`,
 *     on top of the session layer in `lib/chat/session/`
 *   - artifacts, workspace and produced files → `hooks/use-chat-artifacts.ts`
 *   - the side panel's open state and tab → `hooks/use-rail.ts`
 *   - folding earlier turns → `hooks/use-fold.ts`
 *   - skills, connectors and the approval prompt → `hooks/use-extensions.ts`
 *   - the header, transcript, notices, composer, panel dock and dialogs → `shell/`
 */
import * as React from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";

import { ApprovalDialog } from "@/components/chat/approval-dialog";
import { AutoBuildDialog } from "@/components/chat/auto-build-dialog";
import { ChatRailMount } from "@/components/chat/chat-rail-mount";
import { HistoryRail } from "@/components/chat/history-rail";
import { PlanPanel } from "@/components/chat/plan-panel";
import { ResearchProgress } from "@/components/chat/research-progress";
import { RunStatusBar } from "@/components/chat/run-status-bar";
import { useConversationUrl } from "@/components/chat/use-conversation-url";
import { useAtlasPorts } from "@/components/chat/hooks/use-atlas-ports";
import { makeChatVoiceRunner } from "@/components/chat/voice-runner";
import { useChatArtifacts } from "@/components/chat/hooks/use-chat-artifacts";
import { needsKeyFor, useChatTurns } from "@/components/chat/hooks/use-chat-turns";
import { useExtensions } from "@/components/chat/hooks/use-extensions";
import { useFold } from "@/components/chat/hooks/use-fold";
import { useRail } from "@/components/chat/hooks/use-rail";
import { ArtifactDock } from "@/components/chat/shell/artifact-dock";
import { AskUserCard } from "@/components/chat/shell/ask-user-card";
import { ChatComposer } from "@/components/chat/shell/chat-composer";
import { ChatDialogs, type ChatDialog } from "@/components/chat/shell/chat-dialogs";
import { EmptyState } from "@/components/chat/shell/empty-state";
import { FoldNotice, RepairNotice } from "@/components/chat/shell/notices";
import { ThreadHeader } from "@/components/chat/shell/thread-header";
import { BrowserOverlay } from "@/components/browser/browser-overlay";
import { Transcript } from "@/components/chat/shell/transcript";
import { ProviderBanner } from "@/components/provider-banner";
import { ResizeHandle } from "@/components/ui/resizable";
import { Toaster } from "@/components/ui/toast";

import { announce, useAtlasEvent } from "@/lib/atlas-events";
import { getModelById } from "@/lib/catalog";
import { editStep, rejectPlan, removeStep } from "@/lib/agent/plan";
import { formatArtifactErrors } from "@/lib/chat/artifact-bridge";
import { parseAttachment, admitFiles, rejectionAttachment } from "@/lib/chat/attachments";
import { applyFold, keepRecentFor, planCompaction } from "@/lib/chat/compact";
import { sessionCostUsd } from "@/lib/chat/cost";
import { buildEscalationPayload, stashEscalation } from "@/lib/chat/escalate";
import { downloadText, slugify, toJSON, toMarkdown } from "@/lib/chat/export";
import { measureHealth, shouldSuggestSummarize } from "@/lib/chat/health";
import {
  EMPTY_RUN_CLOCK,
  EMPTY_RUN_METERS,
  NO_CONVERSATION,
  useChatRunStore,
  waitForRunEnd,
} from "@/lib/chat/session/run-store";
import { childrenMap, siblingsOf } from "@/lib/chat/tree";
import type { Attachment, WebSource } from "@/lib/chat/types";
import { toRelativePath, toWorkspacePath } from "@/lib/chat/workspace/fs";
import { useMediaQueryLayout } from "@/lib/hooks/use-media-query";
import { useResizableSurface, type PanelSpec } from "@/lib/hooks/use-panel-resize";
import { useProviders } from "@/lib/hooks/use-providers";
import { useTTS } from "@/lib/hooks/use-speech";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { CHAT_ARTIFACT, CHAT_CENTER_MIN, CHAT_HISTORY } from "@/lib/panels";
import { useChatStore } from "@/lib/store/chat-store";
import { isEnabled } from "@/lib/store/flags-store";
import { useIncognitoStore } from "@/lib/store/incognito-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { useMemoryStore } from "@/lib/store/memory-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { useToolSupportStore } from "@/lib/store/tool-support-store";
import { useUIStore } from "@/lib/store/ui-store";

// The spoken conversation overlay, loaded only when someone starts one.
const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((m) => m.VoiceMode), {
  ssr: false,
});

/** Stable, so a selector reading an absent entry does not re-render forever. */
const NO_PROGRESS: Record<string, string> = {};

/**
 * What "Edit this artifact" sends. A patch rather than a rewrite: re-emitting
 * hundreds of lines to move a heading is slow, runs into the output limit, and
 * gives the model that many chances to change something it was not asked to.
 */
const editArtifactPrompt = (instruction: string) =>
  `Update the artifact: ${instruction}. Use the \`artifact\` tool with \`update\` to patch ` +
  `just the part that changes; only fall back to \`rewrite\` if the change is too broad to patch. ` +
  `If the build has several files, \`list\` them first and give \`path\` so you patch the right one.`;

export function ChatClient() {
  // ── Stores ────────────────────────────────────────────────────────────────
  const providers = useProviders();
  const activeModelId = useUIStore((s) => s.activeModelId);
  const setActiveModel = useUIStore((s) => s.setActiveModel);
  const keyHeaders = useUserKeyHeaders();
  const hasKey = useKeysStore((s) => s.keysPresent.length > 0);
  const setKeyModalOpen = useKeysStore((s) => s.setKeyModalOpen);
  const searchKey = useKeysStore((s) => s.searchKey);
  const githubKey = useKeysStore((s) => s.githubKey);
  const toolNegatives = useToolSupportStore((s) => s.negatives);
  const recordToolsUnsupported = useToolSupportStore((s) => s.recordToolsUnsupported);
  const toolsViaText = useToolSupportStore((s) => s.viaText);
  const recordToolsViaText = useToolSupportStore((s) => s.recordToolsViaText);
  const {
    conversations,
    activeId,
    messages,
    tree,
    init,
    select,
    newChat,
    setProject,
    patchMessage,
    setAgenticOverride,
  } = useChatStore();
  const settings = useSettingsStore();
  const memItems = useMemoryStore((s) => s.items);
  const memorySummary = useMemoryStore((s) => s.summary);
  const addMemory = useMemoryStore((s) => s.add);
  const projects = useProjectsStore((s) => s.projects);
  const incognito = useIncognitoStore((s) => s.active);
  const tts = useTTS();
  const atlasPorts = useAtlasPorts(settings.atlasTools);

  // ── Page state ────────────────────────────────────────────────────────────
  const [input, setInput] = React.useState("");
  /** The user message the composer is editing (↑), or null when writing a new one. */
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<Attachment[]>([]);
  const [parsing, setParsing] = React.useState(false);
  const [dialog, setDialog] = React.useState<ChatDialog | null>(null);
  const [browserOpen, setBrowserOpen] = React.useState(false);
  const closeBrowser = React.useCallback(() => setBrowserOpen(false), []);
  /** A spoken conversation is open over this chat. */
  const [voiceOpen, setVoiceOpen] = React.useState(false);
  // Project for a not-yet-created chat; once a conversation exists, its own wins.
  const [pendingProjectId, setPendingProjectId] = React.useState<string | null>(null);

  const activeConv = conversations.find((c) => c.id === activeId) ?? null;
  const activeProjectId = activeConv?.projectId ?? pendingProjectId;
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const model = getModelById(activeModelId);

  const ext = useExtensions();
  const fold = useFold(activeId, keyHeaders);

  // The run is held outside React, by conversation; these read what the turn
  // on screen is doing.
  const runKey = activeId ?? NO_CONVERSATION;
  const turnRunning = useChatRunStore((s) => runKey in s.running);
  const toolProgress = useChatRunStore((s) => s.progress[runKey] ?? NO_PROGRESS);
  const runMeters = useChatRunStore((s) => s.meters[runKey] ?? EMPTY_RUN_METERS);
  const runClock = useChatRunStore((s) => s.clocks[runKey] ?? EMPTY_RUN_CLOCK);

  // The elapsed clock, only while a turn runs: the cheapest sign that a long
  // turn is alive rather than wedged.
  React.useEffect(() => {
    if (!turnRunning) return;
    const id = setInterval(() => {
      useChatRunStore
        .getState()
        .setClock(runKey, (c) => (c.startedAt ? { ...c, elapsedMs: Date.now() - c.startedAt } : c));
    }, 1000);
    return () => clearInterval(id);
  }, [turnRunning, runKey]);

  // `streaming` here includes side jobs (a plan draft), which the turn hook
  // owns; the artifacts hook needs it before that hook exists, so it reads the
  // run alone and the difference is a plan draft, which makes no artifact.
  const arts = useChatArtifacts(activeId, messages, turnRunning);

  const toolCount = messages[messages.length - 1]?.toolCalls?.length ?? 0;
  const railSignals = React.useMemo(
    () => ({
      hasConversation: !!activeId,
      artifactCount: arts.artifactCount,
      workspaceFileCount: arts.workspaceSnap.files.length,
      producedFileCount: arts.blobs.length,
      toolCallCount: toolCount,
      streaming: turnRunning,
    }),
    [activeId, arts.artifactCount, arts.workspaceSnap.files.length, arts.blobs.length, toolCount, turnRunning],
  );
  const rail = useRail(railSignals, activeId);

  // ── Context health ────────────────────────────────────────────────────────
  const [systemChars, setSystemChars] = React.useState(0);
  const health = React.useMemo(
    () =>
      measureHealth(
        // Folded, because folding is the remedy the meter exists to prompt.
        applyFold(messages, fold.summary),
        activeModelId,
        { systemChars, searchChars: 0, toolTranscriptChars: runMeters.contextChars },
      ),
    [messages, activeModelId, systemChars, runMeters.contextChars, fold.summary],
  );
  const sessionCost = React.useMemo(() => sessionCostUsd(messages), [messages]);

  /**
   * One search against the configured backend. Never throws, and returns the
   * reason alongside the results: the route answers 200 with no sources on
   * every failure, so the reason is the only thing distinguishing "nothing
   * matched" from "your key was rejected".
   */
  const runSearch = React.useCallback(
    async (query: string, count = 5): Promise<{ sources: WebSource[]; error?: string }> => {
      try {
        const res = await fetch("/api/v1/search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(searchKey ? { "x-search-key": searchKey } : {}),
          },
          body: JSON.stringify({ query, count, provider: settings.searchProvider }),
        });
        const j = await res.json();
        return {
          sources: Array.isArray(j.sources) ? (j.sources as WebSource[]) : [],
          error: typeof j.error === "string" ? j.error : undefined,
        };
      } catch {
        return { sources: [], error: "The search request did not complete." };
      }
    },
    [searchKey, settings.searchProvider],
  );

  // ── Turns ─────────────────────────────────────────────────────────────────
  const turns = useChatTurns({
    activeModelId,
    keyHeaders,
    needsKey: (id) => needsKeyFor(id, hasKey, providers.servePaid),
    openKeyDialog: () => setKeyModalOpen(true),
    githubKey,
    toolSupport: { negatives: toolNegatives, viaText: toolsViaText },
    recordToolsUnsupported,
    recordToolsViaText,
    memItems,
    memorySummary,
    addMemory,
    incognito,
    project: activeProject
      ? {
          id: activeProject.id,
          instructions: activeProject.instructions,
          files: activeProject.files.map((f) => ({ name: f.name, text: f.text })),
        }
      : null,
    pendingProjectId,
    clearPendingProject: () => setPendingProjectId(null),
    connectors: ext.connectors,
    skillCount: ext.skillCount,
    requestApproval: ext.requestApproval,
    openArtifact: arts.openArtifact,
    artifactFiles: arts.artifactFiles,
    workspaceSnap: arts.workspaceSnap,
    bumpArtifacts: arts.bumpArtifacts,
    bumpWorkspace: arts.bumpWorkspace,
    bumpBlobs: arts.bumpBlobs,
    selectPath: arts.setSelectedPath,
    openRail: () => rail.openRail("build-start"),
    railNewTurn: rail.newTurn,
    foldSummary: fold.summaryRef,
    compact: fold.compact,
    stopSummary: fold.stopSummary,
    clearFoldNotice: () => fold.setNotice(null),
    contextUsage: health.usage,
    atlasPorts,
    search: runSearch,
    tts,
    clearComposer: () => {
      setInput("");
      setPending([]);
    },
  });
  const { streaming } = turns;
  // Fed back into the health meter, which reads the previous turn's prompt size.
  React.useEffect(() => setSystemChars(turns.systemChars), [turns.systemChars]);

  // ── Lifecycle ─────────────────────────────────────────────────────────────
  React.useEffect(() => {
    init();
  }, [init]);

  // A shared `/chat?model=…` link picks the model. Read once: the component
  // lives in the route's layout and has no page props.
  React.useEffect(() => {
    const initialModelId = new URLSearchParams(window.location.search).get("model");
    if (initialModelId && getModelById(initialModelId)) setActiveModel(initialModelId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => setEditingId(null), [activeId]);

  // Handlers passed to memoised children keep a stable identity and read the
  // current values through this ref, so no closure is ever stale.
  const workspacePaths = arts.workspaceSnap.files.map((f) => f.path);
  const latest = React.useRef({ turns, tts, select, artifactFiles: arts.artifactFiles, pickTab: rail.pickTab, workspacePaths });
  latest.current = { turns, tts, select, artifactFiles: arts.artifactFiles, pickTab: rail.pickTab, workspacePaths };

  const start = React.useCallback(() => {
    latest.current.turns.stop({ keepTurn: true });
    latest.current.tts.cancel();
    newChat();
    latest.current.turns.setPlan(null);
    rail.setOpen(false);
    setPending([]);
    setInput("");
    setPendingProjectId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newChat]);
  useAtlasEvent("new", () => start());

  /** Leave this conversation for another. The turn keeps running in the background. */
  const switchConversation = React.useCallback((id: string) => {
    latest.current.turns.stop({ keepTurn: true });
    latest.current.tts.cancel();
    rail.setOpen(false);
    void latest.current.select(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useConversationUrl(switchConversation);

  // The model belongs to the conversation. Opening one selects its model;
  // picking a model inside one records it there. The second effect skips the
  // commit in which the conversation changed, or it would write the previous
  // conversation's model into the one just opened.
  const conversationModel = activeConv?.modelId;
  React.useEffect(() => {
    if (conversationModel && getModelById(conversationModel)) setActiveModel(conversationModel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);
  const modelSyncedFor = React.useRef(activeId);
  React.useEffect(() => {
    if (modelSyncedFor.current !== activeId) {
      modelSyncedFor.current = activeId;
      return;
    }
    if (activeId) void useChatStore.getState().setConversationModel(activeId, activeModelId);
  }, [activeId, activeModelId]);

  // Esc stops a running reply — not while a dialog or menu is open (Esc closes
  // those first), and not from a text field other than the composer.
  const streamingRef = React.useRef(streaming);
  streamingRef.current = streaming;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      if (!streamingRef.current) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      if ((e.target as HTMLElement | null)?.tagName === "INPUT") return;
      latest.current.turns.stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── Layout ────────────────────────────────────────────────────────────────
  const rootRef = React.useRef<HTMLDivElement>(null);
  const historyToggleRef = React.useRef<HTMLButtonElement>(null);
  // Layout-effect media queries: these decide sizes, and the post-paint
  // variant would paint one frame with an off-screen panel holding its width.
  const railVisible = useMediaQueryLayout("(min-width: 1024px)");
  const artifactDocked = useMediaQueryLayout("(min-width: 1280px)");
  const chatSpecs = React.useMemo<PanelSpec[]>(
    () => [
      {
        key: "chatHistory",
        cssVar: "--atlas-chat-history",
        constraints: CHAT_HISTORY,
        axis: "x",
        anchoredRight: false,
        centerMin: CHAT_CENTER_MIN,
        label: "Chat history",
        active: railVisible,
        toggleRef: historyToggleRef,
      },
      {
        key: "chatArtifact",
        cssVar: "--atlas-chat-artifact",
        constraints: CHAT_ARTIFACT,
        axis: "x",
        anchoredRight: true,
        centerMin: CHAT_CENTER_MIN,
        label: "Artifact panel",
        // Closed means zero extent, so it takes no part in the width budget.
        active: artifactDocked && rail.shown,
      },
    ],
    [railVisible, artifactDocked, rail.shown],
  );
  const panels = useResizableSurface(rootRef, chatSpecs);
  const history = panels.chatHistory;

  // Ctrl/⌘+B toggles the history rail. Capture phase, so an editor never sees it.
  const historyRef = React.useRef(history);
  historyRef.current = history;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "b") return;
      e.preventDefault();
      e.stopPropagation();
      historyRef.current.toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);

  // ── Handlers ──────────────────────────────────────────────────────────────
  const childrenByParent = React.useMemo(() => childrenMap(tree.nodes), [tree.nodes]);

  async function handleFiles(list: FileList | File[]) {
    const files = Array.from(list);
    if (!files.length) return;
    // Decided before any parsing: reading a hundred images into data URLs and
    // then finding the request too large costs a hung tab.
    const { accepted, rejected } = admitFiles(pending.length, files);
    if (rejected.length) {
      setPending((p) => [...p, ...rejected.map((r) => rejectionAttachment(r.name, r.reason))]);
    }
    if (!accepted.length) return;
    setParsing(true);
    for (const f of accepted) {
      const att = await parseAttachment(f);
      setPending((p) => [...p, att]);
    }
    setParsing(false);
  }

  const handleFixArtifact = React.useCallback((errors: string[]) => {
    void latest.current.turns.send(formatArtifactErrors(errors), []);
  }, []);

  const bubbleHandlers = React.useMemo(
    () => ({
      onSibling: (id: string, dir: -1 | 1) => {
        const state = useChatStore.getState();
        const sib = siblingsOf(state.tree, id);
        const next = sib.index + dir;
        if (next >= 0 && next < sib.ids.length) state.selectSibling(sib.ids[next]);
      },
      onPin: (id: string, pinned: boolean) => void useChatStore.getState().setPinned(id, !pinned),
      onOpenArtifact: () => rail.setOpen(true),
      onRegenerate: (id: string, modelId?: string) =>
        void latest.current.turns.regenerate(id, modelId),
      onEdit: (id: string, text: string) => void latest.current.turns.editUser(id, text),
      onContinue: (id: string) => void latest.current.turns.continueTurn(id),
      onResume: (id: string) => void latest.current.turns.resumeInterrupted(id),
      onSecondOpinion: (id: string, modelId: string) =>
        void latest.current.turns.secondOpinion(id, modelId),
      onOpenSettings: () => setDialog("settings"),
      // Fork copies history up to this turn into a new conversation, and the
      // build with it: everything a build is made of is keyed by conversation.
      onFork: async (id: string) => {
        const from = useChatStore.getState().activeId;
        const newId = await useChatStore.getState().forkConversation(id);
        if (!newId) return;
        if (from) {
          const { copyBuild } = await import("@/lib/chat/artifact-remix");
          const copied = await copyBuild(from, newId);
          if (copied.files) arts.bumpArtifacts();
          if (copied.workspaceFiles) arts.bumpWorkspace();
        }
        announce("Forked into a new conversation");
      },
    }),
    // Every member reads through the store or `latest`; the setters are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /**
   * Take the build into a fresh conversation, leaving the transcript behind:
   * the useful move when a long thread has arrived somewhere good and the
   * history has stopped helping.
   */
  const handleRemixArtifact = React.useCallback(async () => {
    const state = useChatStore.getState();
    const from = state.activeId;
    if (!from) return;
    const source = state.conversations.find((c) => c.id === from);
    const newId = await state.startConversation(
      `${source?.title ?? "Build"} (remix)`,
      source?.modelId,
      source?.projectId ?? null,
    );
    const { copyBuild } = await import("@/lib/chat/artifact-remix");
    const copied = await copyBuild(from, newId);
    arts.setSelectedPath(null);
    arts.bumpArtifacts();
    arts.bumpWorkspace();
    announce(
      copied.files
        ? `Remixed ${copied.files} ${copied.files === 1 ? "file" : "files"} into a new chat`
        : "Started a new chat",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The preview's runtime errors, attributed to the turn that produced the
  // artifact. Merged, never replaced: an empty report is a freshly mounted
  // frame, not evidence that the artifact is clean.
  const lastArtifactMessageId = arts.lastArtifactMessageId;
  const handleArtifactErrors = React.useCallback(
    (errors: string[]) => {
      if (!lastArtifactMessageId || !errors.length) return;
      const prev = useChatStore.getState().tree.nodes[lastArtifactMessageId]?.artifactErrors ?? [];
      const merged = [...prev];
      for (const e of errors) if (!merged.includes(e)) merged.push(e);
      if (merged.length !== prev.length) patchMessage(lastArtifactMessageId, { artifactErrors: merged });
    },
    [lastArtifactMessageId, patchMessage],
  );

  const handleRailStop = React.useCallback(() => latest.current.turns.stop(), []);
  const handleEditArtifact = React.useCallback(
    (instruction: string) => void latest.current.turns.send(editArtifactPrompt(instruction), []),
    [],
  );
  const handleOpenSettings = React.useCallback(() => setDialog("settings"), []);
  /** Spoken turns go into this conversation as ordinary chat turns. */
  const voiceRunner = React.useMemo(
    () =>
      makeChatVoiceRunner({
        send: (text) => latest.current.turns.send(text, [], { voice: true }),
        stop: () => latest.current.turns.stop(),
        subscribe: (listener) => useChatStore.subscribe((s) => listener(s.messages.at(-1))),
        lastMessage: () => useChatStore.getState().messages.at(-1),
      }),
    [],
  );
  const handleAskAboutSelection = React.useCallback(
    (prompt: string) => void latest.current.turns.send(prompt, []),
    [],
  );
  /**
   * A hand edit, saved as a new version of the file on screen. Kind, language
   * and title come from that file's newest version: the user changed its
   * contents, not what it is.
   */
  const handleSaveCode = React.useCallback(async (path: string, code: string) => {
    const conversationId = useChatStore.getState().activeId;
    if (!conversationId) return;
    const file = latest.current.artifactFiles.find((f) => f.path === path);
    const from = file?.versions[file.versions.length - 1];
    if (!from) return;
    const { recordVersion } = await import("@/lib/chat/artifact-repo");
    await recordVersion({
      conversationId,
      path: path || undefined,
      kind: from.type,
      lang: from.lang,
      title: from.title,
      code,
    });
    // A build's files live in its workspace, which the model reads and which
    // is mirrored back into artifacts after every build turn. Writing only the
    // artifact would have the next turn quietly undo the edit.
    const abs = path ? toWorkspacePath(path) : null;
    if (abs && latest.current.workspacePaths.includes(abs)) {
      const { bindWorkspace } = await import("@/lib/chat/workspace/fs");
      await (await bindWorkspace(conversationId)).files.write(abs, code);
      arts.bumpWorkspace();
    }
    arts.bumpArtifacts();
    announce(`Saved ${path || "the artifact"} as a new version`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const handleContinueRun = React.useCallback(() => {
    // Read from the store: this button lives in the rail, which outlives a turn.
    const path = useChatStore.getState().messages;
    for (let i = path.length - 1; i >= 0; i--) {
      if (path[i].role === "assistant") {
        void latest.current.turns.continueTurn(path[i].id);
        return;
      }
    }
  }, []);
  const handleOpenWorkspaceFile = React.useCallback((path: string) => {
    const rel = toRelativePath(path);
    // Only files that also exist as artifacts have a preview to open.
    if (rel && latest.current.artifactFiles.some((f) => f.path === rel)) {
      arts.setSelectedPath(rel);
      latest.current.pickTab("preview");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function assignProject(projectId: string | null) {
    if (activeId) setProject(activeId, projectId);
    else setPendingProjectId(projectId);
  }

  function exportChat(kind: "md" | "json" | "html") {
    if (!activeConv || messages.length === 0) return;
    if (kind === "html") {
      void import("@/components/chat/export-html").then((m) => m.exportHtml(activeConv, messages));
      return;
    }
    const base = slugify(activeConv.title);
    if (kind === "md") downloadText(`${base}.md`, toMarkdown(activeConv, messages), "text/markdown");
    else downloadText(`${base}.json`, toJSON(activeConv, messages), "application/json");
  }

  function escalateToCode() {
    if (!isEnabled("chatEscalation")) return;
    const payload = buildEscalationPayload(messages, activeId ?? undefined);
    stashEscalation(payload);
    window.location.href = `/code?escalation=${payload.id}`;
  }

  /** A deliberate choice of mode overrides an earlier per-turn "just answer". */
  function modeDecided() {
    if (activeId) setAgenticOverride(activeId, null);
    turns.setAutoBuildTurn(null);
  }

  /**
   * "Just answer" during an automatic build. Mid-turn it has to actually
   * answer, so the build is stopped and the turn re-run with the override set —
   * once the stopped run has ended, or the re-run sees it still going.
   */
  function declineAutoBuild() {
    if (activeId) setAgenticOverride(activeId, false);
    turns.setAutoBuildTurn(null);
    if (!streaming) return;
    const last = useChatStore.getState().messages.at(-1);
    turns.stop();
    if (last?.role === "assistant") {
      void waitForRunEnd(runKey).then(() =>
        setTimeout(() => void latest.current.turns.regenerate(last.id), 30),
      );
    }
  }

  // The newest reply, by id: consumers take its fields, which change a few
  // times a turn, never the message, which is replaced every 48ms.
  const lastAssistantId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i].id;
    }
    return null;
  }, [messages]);
  const lastAssistant = lastAssistantId ? (tree.nodes[lastAssistantId] ?? null) : null;

  /**
   * The side panel, mounted once and placed by breakpoint. `ChatRailMount` is
   * memoised, so every value here is a primitive, a stable callback, or an
   * array whose identity tracks its contents.
   */
  const railMount = (
    <ChatRailMount
      tab={rail.tab}
      onTabChange={rail.pickTab}
      onClose={rail.close}
      toolCalls={lastAssistant?.toolCalls}
      reasoning={lastAssistant?.reasoning}
      progress={toolProgress}
      streaming={streaming}
      rounds={runMeters.rounds}
      maxRounds={runMeters.maxRounds}
      spentUsd={runMeters.spentUsd}
      maxUsd={runMeters.maxUsd}
      contextChars={runMeters.contextChars}
      contextWindow={runMeters.contextChars ? model?.contextWindow : undefined}
      elapsedMs={runClock.elapsedMs}
      runSummary={runMeters.summary}
      onStop={handleRailStop}
      // Only once the turn has settled: a Continue beside a run still going
      // would be a control for a state the user is not in.
      stop={
        !streaming && lastAssistant?.stoppedBy && lastAssistant?.stopReason
          ? {
              reason: lastAssistant.stopReason,
              message: lastAssistant.stoppedBy,
              spentUsd: lastAssistant.costUsd,
            }
          : undefined
      }
      onContinueRun={handleContinueRun}
      onOpenSettings={handleOpenSettings}
      workspace={arts.workspaceSnap}
      conversationId={activeId}
      produced={arts.produced}
      artifactFiles={arts.artifactFiles}
      selectedPath={arts.selectedPath}
      onSelectPath={arts.setSelectedPath}
      artifactId={arts.selectedRecord?.id ?? null}
      onRevert={arts.revert}
      onFix={handleFixArtifact}
      onErrors={handleArtifactErrors}
      onRemix={handleRemixArtifact}
      onEditArtifact={handleEditArtifact}
      onSaveCode={handleSaveCode}
      onAskAboutSelection={handleAskAboutSelection}
      onOpenWorkspaceFile={handleOpenWorkspaceFile}
    />
  );

  const empty = messages.length === 0;

  return (
    <div ref={rootRef} className="-mb-24 flex h-[calc(100dvh-4rem)] overflow-hidden lg:mb-0">
      {/* History rail. Its width is a CSS var, so dragging it never re-renders
          the transcript. */}
      <aside
        id={history.id}
        data-collapsed={history.collapsed}
        className="atlas-panel hidden w-[var(--atlas-chat-history,16rem)] shrink-0 overflow-hidden bg-surface/40 lg:block"
      >
        <HistoryRail
          activeId={activeId}
          onNew={start}
          onSelect={switchConversation}
          onOpenProjects={() => setDialog("projects")}
          onOpenMemory={() => setDialog("memory")}
        />
      </aside>
      <ResizeHandle {...history.handleProps} orientation="vertical" className="hidden lg:block" />

      <div className="flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
        <ThreadHeader
          history={history}
          historyToggleRef={historyToggleRef}
          activeId={activeId}
          modelName={model?.name}
          projectName={activeProject?.name ?? null}
          sessionCost={sessionCost}
          health={empty ? null : health}
          hasArtifact={arts.artifactCount > 0}
          canExport={!empty}
          onToggleArtifact={() => rail.setOpen((v) => !v)}
          onExport={exportChat}
          onNew={start}
          onSelect={switchConversation}
          onOpenProjects={() => setDialog("projects")}
          onOpenMemory={() => setDialog("memory")}
          onOpenPlugins={() => setDialog("plugins")}
          onOpenSettings={() => setDialog("settings")}
          onOpenBrowser={() => setBrowserOpen(true)}
        />
        {browserOpen && <BrowserOverlay onClose={closeBrowser} />}

        <Transcript
          messages={messages}
          childrenByParent={childrenByParent}
          modelName={model?.name ?? "Atlas"}
          streaming={streaming}
          toolProgress={toolProgress}
          tts={tts}
          conversationId={activeId}
          handlers={bubbleHandlers}
          onFiles={(files) => void handleFiles(files)}
          banner={
            !providers.loading && !providers.any ? (
              <div className="mx-auto max-w-3xl px-4 pt-5">
                <ProviderBanner />
              </div>
            ) : null
          }
          empty={
            <EmptyState
              onPick={(p) => void turns.send(p, [])}
              disabled={streaming}
              model={model}
            />
          }
        />

        {turns.plan && (
          <PlanPanel
            plan={turns.plan}
            busy={streaming}
            onApprove={turns.approvePlan}
            onReject={() => turns.setPlan((p) => (p ? rejectPlan(p) : p))}
            onEditStep={(id, text) => turns.setPlan((p) => (p ? editStep(p, id, text) : p))}
            onRemoveStep={(id) => turns.setPlan((p) => (p ? removeStep(p, id) : p))}
            onAbort={turns.stopPlan}
            onDismiss={() => turns.setPlan(null)}
          />
        )}

        {turns.research && (
          <ResearchProgress
            rounds={turns.research.rounds}
            done={turns.research.done}
            summary={turns.research.summary}
            warning={turns.research.warning}
            onDismiss={() => turns.setResearch(null)}
          />
        )}

        {fold.notice && (
          <FoldNotice
            notice={fold.notice}
            incognito={incognito}
            onUndo={() => void fold.undo()}
            onDismiss={() => fold.setNotice(null)}
          />
        )}

        {turns.repair && (
          <RepairNotice
            repair={turns.repair}
            onFixAgain={(errors) => {
              turns.setRepair(null);
              handleFixArtifact(errors);
            }}
            onDismiss={() => turns.setRepair(null)}
          />
        )}

        {turns.question && (
          <AskUserCard
            question={turns.question.question}
            options={turns.question.options}
            onAnswer={turns.answerQuestion}
          />
        )}

        <RunStatusBar runKey={runKey} contextWindow={model?.contextWindow} />

        <ChatComposer
          input={input}
          setInput={setInput}
          pending={pending}
          onRemoveAttachment={(id) => setPending((p) => p.filter((a) => a.id !== id))}
          parsing={parsing}
          // While the model waits on a question, the composer is where the
          // answer is typed, so it offers Send rather than Stop.
          streaming={streaming && !turns.question}
          skillCount={ext.skillCount}
          connectorCount={ext.connectors.length}
          projectName={activeProject?.name ?? null}
          onOpenDialog={setDialog}
          autoBuild={!!turns.autoBuildTurn && turns.autoBuildTurn.conversationId === (activeId ?? "")}
          onDeclineAutoBuild={declineAutoBuild}
          onModeDecided={modeDecided}
          canEscalate={isEnabled("chatEscalation") && messages.length > 0}
          onEscalate={escalateToCode}
          onSummarize={
            shouldSuggestSummarize(health) &&
            planCompaction(messages, keepRecentFor(model?.contextWindow))
              ? () => void fold.compact(false)
              : undefined
          }
          onFiles={(files) => void handleFiles(files)}
          onSend={() => {
            if (turns.question) {
              const answer = input.trim();
              if (!answer) return;
              setInput("");
              turns.answerQuestion(answer);
            } else if (editingId) {
              // ↑ brought the last message back; Enter resends it as a new version.
              const id = editingId;
              const text = input;
              setEditingId(null);
              setInput("");
              void turns.editUser(id, text);
            } else void turns.send(input, pending);
          }}
          onStop={() => turns.stop()}
          editingLast={!!editingId}
          onEditLast={() => {
            const last = [...messages].reverse().find((m) => m.role === "user");
            if (!last) return;
            setEditingId(last.id);
            setInput(last.content);
          }}
          onCancelEdit={() => {
            setEditingId(null);
            setInput("");
          }}
          onVoiceConversation={() => setVoiceOpen(true)}
        />
      </div>

      <ArtifactDock
        panel={panels.chatArtifact}
        docked={artifactDocked}
        shown={rail.shown}
        onClose={() => rail.setOpen(false)}
      >
        {railMount}
      </ArtifactDock>

      <ChatDialogs
        open={dialog}
        onOpenChange={setDialog}
        onSkillsChanged={ext.refreshSkills}
        onConnectorsChanged={ext.refreshConnectors}
        activeProjectId={activeProjectId}
        onAssignProject={assignProject}
        onUsePrompt={(text) => {
          setInput(text);
          setDialog(null);
        }}
        onAttach={(attachment) => {
          setPending((p) => [...p, attachment]);
          setDialog(null);
        }}
      />
      <ApprovalDialog pending={ext.pendingApproval} onDecide={ext.decide} />
      <AutoBuildDialog open={turns.consentOpen} onDecide={turns.decideAutoBuild} />
      <Toaster />
      {/* Portalled to the body: the page sits inside the route fade, whose
          opacity animation is a stacking context, so a z-50 overlay rendered
          here drew under the top bar and the phone navigation — hiding its
          own controls, End included. */}
      {voiceOpen &&
        createPortal(
          <VoiceMode open onClose={() => setVoiceOpen(false)} runTurn={voiceRunner} />,
          document.body,
        )}
    </div>
  );
}
