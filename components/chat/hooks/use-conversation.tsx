"use client";

/**
 * One conversation with Atlas, wherever it is shown: the Chat page, and Ask
 * Atlas beside any other page. What is typed, attached, asked and answered is
 * the same in both; what stands around it is theirs.
 */

import * as React from "react";
import { CircleAlert, FoldVertical } from "lucide-react";
import { AskCard, answerInWords, ChatChecklist, useOpenAsk } from "@/components/chat/cards";
import { useAtlasPorts } from "@/components/chat/hooks/use-atlas-ports";
import { useChatFiles } from "@/components/chat/hooks/use-chat-files";
import { needsKeyFor, useChatTurns } from "@/components/chat/hooks/use-chat-turns";
import { useExtensions } from "@/components/chat/hooks/use-extensions";
import { useFold } from "@/components/chat/hooks/use-fold";
import { Queue } from "@/components/chat/queue";
import type { ReplyActions } from "@/components/chat/reply";
import { makeChatVoiceRunner } from "@/components/chat/voice-runner";
import type { Around } from "@/components/chat/thread";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { NoticeLine } from "@/components/conversation/notice";
import { toast } from "@/components/ui/toast";
import { getModelById } from "@/lib/catalog";
import { askToFix } from "@/lib/chat/artifact-bridge";
import { describeGiveUp } from "@/lib/chat/artifact-repair";
import { admitFiles, parseAttachment, rejectionAttachment, withOwnName } from "@/lib/chat/attachments";
import { applyFold, keepRecentFor, planCompaction } from "@/lib/chat/compact";
import { measureHealth } from "@/lib/chat/health";
import { enqueue, useQueueStore } from "@/lib/chat/queue";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import { siblingsOf } from "@/lib/chat/tree";
import type { Attachment } from "@/lib/chat/types";
import { useDraft } from "@/lib/hooks/use-draft";
import { useOnline } from "@/lib/hooks/use-online";
import { useProviders } from "@/lib/hooks/use-providers";
import { useTTS } from "@/lib/hooks/use-speech";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { searchFromHere } from "@/lib/research/client";
import { useChatStore } from "@/lib/store/chat-store";
import { useIncognitoStore } from "@/lib/store/incognito-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { useMemoryStore } from "@/lib/store/memory-store";
import { usePanels } from "@/lib/store/panels-store";
import { useProjects } from "@/lib/projects/use-projects";
import { useProjectsStore } from "@/lib/store/projects-store";
import { useToolSupportStore } from "@/lib/store/tool-support-store";
import { useUIStore } from "@/lib/store/ui-store";
import { updateUnsent, useUnsent } from "@/lib/hooks/use-unsent";
import { notify } from "@/lib/workbench/activity";
import { ONLY_COMMENTS } from "@/lib/workbench/context";

export type Conversation = ReturnType<typeof useConversation>;

export function useConversation({ page }: { /** What is on the screen beside it, for a question about that. */ page?: () => string } = {}) {
  const providers = useProviders();
  const keyHeaders = useUserKeyHeaders();
  const hasKey = useKeysStore((s) => s.keysPresent.length > 0);
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const githubKey = useKeysStore((s) => s.githubKey);
  const { negatives, viaText, recordToolsUnsupported, recordToolsViaText } = useToolSupportStore();
  const modelId = useUIStore((s) => s.activeModelId);
  const setModel = useUIStore((s) => s.setActiveModel);
  const memItems = useMemoryStore((s) => s.items);
  const memorySummary = useMemoryStore((s) => s.summary);
  const { projects } = useProjects();
  const temporary = useIncognitoStore((s) => s.active);
  const online = useOnline();
  const tts = useTTS();
  const atlasPorts = useAtlasPorts();

  const activeId = useChatStore((s) => s.activeId);
  const chat = useChatStore((s) => s.conversations.find((c) => c.id === s.activeId));
  const empty = useChatStore((s) => s.messages.length === 0);
  const hydrated = useChatStore((s) => s.hydrated);
  const reading = useChatStore((s) => s.reading !== null && s.reading === s.activeId);

  // A project can be chosen before there is a chat to put in it.
  const [nextProject, setNextProject] = React.useState<string | null>(null);
  const project = projects.find((p) => p.id === (activeId ? chat?.projectId : nextProject)) ?? null;
  const assignProject = (id: string | null) => {
    const chosen = projects.find((p) => p.id === id);
    // One that so far had only code.
    if (chosen) useProjectsStore.getState().ensure(chosen.id, chosen.name);
    if (activeId) void useChatStore.getState().setProject(activeId, id);
    else setNextProject(id);
  };

  const ext = useExtensions();
  const fold = useFold(activeId, keyHeaders);
  const work = useChatFiles(activeId);

  // ── Asking ─────────────────────────────────────────────────────────────────

  const systemChars = React.useRef(0);
  /** How full the model's memory of this chat is. Measured when somebody needs to know, not on every word. */
  const contextUsage = () => {
    const s = useChatStore.getState();
    const meters = s.activeId ? useChatRunStore.getState().meters[s.activeId] : undefined;
    return measureHealth(applyFold(s.messages, fold.summaryRef.current), modelId, { systemChars: systemChars.current, toolTranscriptChars: meters?.contextChars ?? 0 }).usage;
  };

  const turns = useChatTurns({
    activeModelId: modelId,
    keyHeaders,
    // Not known yet is not a no: the provider says so itself if it comes to that.
    needsKey: (id) => !providers.loading && needsKeyFor(id, hasKey, providers.servePaid),
    openKeyDialog: () => openKeys(true),
    githubKey,
    toolSupport: { negatives, viaText },
    recordToolsUnsupported,
    recordToolsViaText,
    memItems,
    memorySummary,
    // What is said to be remembered in a project is about the project.
    addMemory: (fact, source) => (project && !temporary ? useProjectsStore.getState().remember(project.id, fact) : useMemoryStore.getState().add(fact, source)),
    incognito: temporary,
    project: project && { id: project.id, name: project.name, instructions: project.instructions, notes: project.notes.map((n) => n.text) },
    pendingProjectId: nextProject,
    clearPendingProject: () => setNextProject(null),
    connectors: ext.connectors,
    openFile: work.open ?? undefined,
    refreshFiles: work.refresh,
    refreshProduced: work.refreshProduced,
    foldSummary: fold.summaryRef,
    compact: fold.compact,
    stopSummary: fold.stopSummary,
    clearFoldNotice: () => fold.setNotice(null),
    contextUsage,
    atlasPorts,
    page,
    search: searchFromHere,
    speak: tts.speak,
    tell: (id, what) => {
      const title = useChatStore.getState().conversations.find((c) => c.id === id)?.title;
      if (!title) return;
      const href = conversationPath(id);
      if (what === "ready") notify({ text: `“${title}” is ready`, tone: "success", href });
      else if (what === "asks") notify({ text: `“${title}” is waiting for your answer`, href });
      else notify({ text: `“${title}” could not be finished`, tone: "error", href });
    },
  });
  systemChars.current = turns.systemChars;
  const { streaming, runKey } = turns;
  const checking = turns.repair?.status === "verifying" ? "trying" : turns.repair?.status === "repairing" ? "fixing" : null;
  const around = React.useMemo<Around>(() => ({ searching: turns.searching, research: turns.research, checking }), [turns.searching, turns.research, checking]);

  // ── The message box ────────────────────────────────────────────────────────

  const [text, setText] = useDraft(temporary ? null : `chat:${activeId ?? "new"}`);
  const [focus, setFocus] = React.useState(0);
  /** The message being changed, or null for a new one. */
  const [editing, setEditing] = React.useState<string | null>(null);
  React.useEffect(() => {
    setEditing(null);
  }, [activeId]);

  const boxKey = `chat:${activeId ?? "new"}`;
  const [beingRead, setBeingRead] = React.useState<string[]>([]);
  const files = useUnsent<Attachment>(boxKey);
  // A temporary chat leaves nothing behind.
  const hold = React.useCallback((key: string, update: (f: Attachment[]) => Attachment[]) => updateUnsent(key, update, !useIncognitoStore.getState().active), []);

  const addFiles = async (list: File[]) => {
    // Decided before any is read: a hundred pictures would hang the tab first.
    const { accepted, rejected } = admitFiles(files.length, list);
    const key = boxKey;
    if (rejected.length) hold(key, (f) => [...f, ...rejected.map((r) => rejectionAttachment(r.name, r.reason))]);
    if (!accepted.length) return;
    setBeingRead((b) => [...b, key]);
    try {
      for (const file of accepted) {
        const read = await parseAttachment(file);
        hold(key, (f) => [...f, withOwnName(read, f)]);
      }
    } finally {
      setBeingRead((b) => b.toSpliced(b.indexOf(key), 1));
    }
  };

  // Whatever outlives a render reads the present through this.
  const latest = React.useRef({ turns, work, tts, text, runKey, files, boxKey });
  latest.current = { turns, work, tts, text, runKey, files, boxKey };
  const takeComments = React.useCallback(() => {
    const { files, boxKey } = latest.current;
    const comments = files.filter((f) => f.pointed === "comment");
    if (comments.length) hold(boxKey, (f) => f.filter((a) => a.pointed !== "comment"));
    return { text: comments.map((c) => c.text).join("\n\n"), labels: comments.map((c) => c.name) };
  }, [hold]);

  const keyNeeded: "none" | "model" | null = providers.loading ? null : !providers.any && !hasKey ? "none" : needsKeyFor(modelId, hasKey, providers.servePaid) ? "model" : null;
  const openAsk = useOpenAsk(runKey);

  const submit = () => {
    const about = files.filter((f) => f.pointed);
    const said = text.trim() || (about.some((f) => f.pointed === "comment") ? ONLY_COMMENTS : "");
    if (openAsk) {
      if (!said) return;
      setText("");
      hold(boxKey, (f) => f.filter((a) => !a.pointed));
      return answerInWords(runKey, openAsk, [said, ...about.map((a) => a.text)].join("\n\n"));
    }
    if (editing) {
      if (!said) return;
      setText("");
      setEditing(null);
      return void turns.editUser(editing, said);
    }
    const sent = files.filter((f) => !f.failed);
    if (!said && !sent.length) return;
    // Kept in the box: it is what the key is wanted for.
    if (keyNeeded) return openKeys(true);
    setText("");
    hold(boxKey, () => []);
    if (turns.occupied() || !online) return enqueue(runKey, said, sent);
    void turns.send(said, sent);
  };

  // What waits in line goes out when the answer before it is done. This is for
  // what else can have held it up: no connection, no key, or a word from the person.
  const line = useQueueStore((s) => s.lines[runKey]);
  const quiet = !streaming && !turns.settling;
  React.useEffect(() => {
    if (quiet && online && !keyNeeded && line) latest.current.turns.next();
  }, [quiet, online, keyNeeded, line, runKey]);

  /** As if the person had typed it. */
  const say = React.useCallback((t: string, files: Attachment[] = []) => {
    const { turns, runKey } = latest.current;
    if (turns.occupied() || !navigator.onLine) enqueue(runKey, t, files);
    else void turns.send(t, files);
  }, []);
  const fill = React.useCallback(
    (t: string) => {
      const typed = latest.current.text.trim();
      setText(typed ? `${typed}\n${t}` : t);
      setFocus((n) => n + 1);
    },
    [setText],
  );

  /** For who fills the box from outside: a prompt or a file from a connector. */
  React.useEffect(() => {
    const intoMessage = (what: { text?: string; attachment?: Attachment }) => {
      if (what.text) fill(what.text);
      if (what.attachment) {
        hold(boxKey, (f) => [...f, what.attachment!]);
        // After a comment comes the next one, not the message.
        if (what.attachment.pointed !== "comment") setFocus((n) => n + 1);
      }
      usePanels.getState().closeSettings();
    };
    usePanels.setState({ intoMessage });
    return () => {
      if (usePanels.getState().intoMessage === intoMessage) usePanels.setState({ intoMessage: null });
    };
  }, [fill, hold, boxKey]);

  // ── From one chat to another ───────────────────────────────────────────────

  React.useEffect(() => void useChatStore.getState().init(), []);

  /** What goes on here goes on without anybody looking. A temporary chat ends when it is left, and so does its answer. */
  const { stopSummary } = fold;
  const leave = React.useCallback(() => {
    if (useIncognitoStore.getState().active) latest.current.turns.stop();
    stopSummary();
    latest.current.tts.cancel();
    useUIStore.getState().setMobileNavOpen(false);
  }, [stopSummary]);
  const startOver = React.useCallback(
    (inTemporary: boolean) => {
      leave();
      useIncognitoStore.getState().set(inTemporary);
      useChatStore.getState().newChat();
      setNextProject(null);
      setFocus((n) => n + 1);
    },
    [leave],
  );
  const newChat = React.useCallback(() => startOver(false), [startOver]);

  // A chat keeps its model. Opening one selects its model; choosing another in
  // it is recorded there. The render in which the chat changes is skipped, or
  // the model of the chat before would be written into this one.
  const chatModel = chat?.modelId;
  React.useEffect(() => {
    if (chatModel && getModelById(chatModel)) setModel(chatModel, false);
    // Only when another chat is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);
  const modelOf = React.useRef(activeId);
  React.useEffect(() => {
    if (modelOf.current !== activeId) {
      modelOf.current = activeId;
      return;
    }
    if (activeId) void useChatStore.getState().setConversationModel(activeId, modelId);
  }, [activeId, modelId]);

  // Esc stops an answer, unless it was meant for something that is open.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || !latest.current.turns.occupied()) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      if ((e.target as HTMLElement | null)?.tagName === "INPUT") return;
      latest.current.turns.stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── Around the message box ─────────────────────────────────────────────────

  const fix = React.useCallback(
    (items: string[], what: string, broken?: boolean) => {
      const { text, report } = askToFix(items, what, broken);
      say(text, [report]);
    },
    [say],
  );

  /** Whether the start of this chat could be summed up. Looked at when an answer has ended. */
  const [canFold, setCanFold] = React.useState(false);
  React.useEffect(() => {
    if (quiet) setCanFold(!!planCompaction(useChatStore.getState().messages, keepRecentFor(getModelById(modelId)?.contextWindow)));
  }, [quiet, activeId, empty, modelId, fold.notice]);

  const above = (
    <>
      {fold.notice && (
        <NoticeLine icon={<FoldVertical aria-hidden />} actions={[{ label: "Undo", onClick: () => void fold.undo() }]} onDismiss={() => fold.setNotice(null)}>
          {fold.notice.auto ? "This chat got long, so Atlas" : "Atlas"} now works from a summary of the first {fold.notice.count} messages. You can still read all of them.
        </NoticeLine>
      )}
      {turns.repair?.status === "gave_up" && turns.repair.surviving.length > 0 && (
        <NoticeLine
          icon={<CircleAlert className="text-danger" aria-hidden />}
          actions={
            turns.repair.gaveUpBecause === "unfixable"
              ? []
              : [
                  {
                    label: "Try again",
                    onClick: () => {
                      const { surviving, path } = turns.repair!;
                      turns.dismissRepair();
                      fix(surviving, path);
                    },
                  },
                ]
          }
          onDismiss={turns.dismissRepair}
        >
          {describeGiveUp(turns.repair)}
        </NoticeLine>
      )}
      <ChatChecklist chat={runKey} />
      <AskCard chat={runKey} remember={ext.remember} />
      <Queue
        chat={runKey}
        offline={!online}
        onSendNow={(id) => void turns.sendNow(id)}
        onEdit={(m) => {
          fill(m.text);
          if (m.attachments.length) hold(boxKey, (f) => [...f, ...m.attachments]);
        }}
      />
    </>
  );

  const placeholder =
    openAsk?.kind === "question"
      ? "Type your answer"
      : openAsk?.kind === "plan"
        ? "Say what to change in the plan"
        : openAsk
          ? "Or say what to do instead"
          : streaming
            ? "Add something while it works"
            : empty
              ? "Ask Atlas anything"
              : "Reply to Atlas";


  /** Everything the message box needs that is the same wherever it stands. */
  const box = {
    value: text,
    onChange: setText,
    onSend: submit,
    running: (streaming || !!checking) && !openAsk,
    onStop: () => turns.stop(),
    placeholder,
    focusKey: `${activeId}:${editing}:${focus}`,
    attachments: files,
    onFiles: (added: File[]) => void addFiles(added),
    onRemoveAttachment: (id: string) => hold(boxKey, (f) => f.filter((a) => a.id !== id)),
    reading: beingRead.includes(boxKey),
    fresh: empty,
    project,
    onProject: assignProject,
    skills: ext.skills,
    editing: !!editing,
    onEditLast: () => {
      const last = useChatStore.getState().messages.findLast((m) => m.role === "user");
      if (!last) return;
      setEditing(last.id);
      setText(last.content);
    },
    onCancelEdit: () => {
      setEditing(null);
      setText("");
    },
    projects,
    onNew: newChat,
    temporary,
    onTemporary: () => startOver(!temporary),
    onSummarise: canFold ? () => void fold.compact(false) : undefined,
    offline: !online,
    keyNeeded,
  };

  return {
    activeId,
    chat,
    empty,
    hydrated,
    reading,
    temporary,
    projects,
    project,
    assignProject,
    ext,
    fold,
    canFold,
    work,
    turns,
    tts,
    runKey,
    streaming,
    busy: streaming || turns.settling || !!checking,
    around,
    openAsk,
    takeComments,
    above,
    box,
    latest,
    addFiles,
    say,
    fill,
    fix,
    leave,
    newChat,
    /** A new chat that will be in this project. */
    startIn: (id: string) => {
      const chosen = projects.find((p) => p.id === id);
      if (chosen) useProjectsStore.getState().ensure(chosen.id, chosen.name);
      setNextProject(id);
    },
    startOver,
  };
}

/** What can be done with a reply. `openMade` shows a file it made, where there is room for that. */
export function useReplyActions(c: Conversation, { openMade }: Pick<ReplyActions, "openMade">): ReplyActions {
  const { latest, tts } = c;
  const canAct = !c.streaming;
  return React.useMemo<ReplyActions>(
    () => ({
      canAct,
      edit: (id, t) => void latest.current.turns.editUser(id, t),
      regenerate: (id, model) => void latest.current.turns.regenerate(id, model),
      secondOpinion: (id, model) => void latest.current.turns.secondOpinion(id, model),
      carryOn: (id) => void latest.current.turns.carryOn(id),
      pin: (id, pinned) => void useChatStore.getState().setPinned(id, pinned),
      version: (id, dir) => {
        const s = useChatStore.getState();
        const { ids, index } = siblingsOf(s.tree, id);
        const next = ids[index + dir];
        if (next) s.selectSibling(next);
      },
      fork: async (id) => {
        if (await useChatStore.getState().forkConversation(id)) toast("Copied into a new chat, up to that answer");
      },
      openMade,
      openSettings: () => usePanels.getState().openSettings(),
      tts,
    }),
    [canAct, tts, openMade, latest],
  );
}

/** The last question of the open chat. */
export const lastAsked = (): string => useChatStore.getState().messages.findLast((m) => m.role === "user")?.content ?? "";

/** What is said in voice mode is an ordinary message of this chat. */
export function useVoiceRunner({ latest }: Conversation) {
  return React.useMemo(
    () =>
      makeChatVoiceRunner({
        send: (t) => latest.current.turns.send(t, [], { voice: true }),
        stop: () => latest.current.turns.stop(),
        subscribe: (listener) => useChatStore.subscribe((s) => listener(s.messages.at(-1))),
        lastMessage: () => useChatStore.getState().messages.at(-1),
      }),
    [latest],
  );
}
