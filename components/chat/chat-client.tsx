"use client";

/**
 * Chat, put together: the list on the left, the conversation, and the panes
 * around it.
 *
 * Each part works by itself and is explained where it lives:
 *   asking and answering     hooks/use-chat-turns, on top of lib/chat/session
 *   what was made            hooks/use-chat-files
 *   the panes                hooks/use-chat-panes
 *   making room              hooks/use-fold
 *   skills and connectors    hooks/use-extensions
 *
 * The conversation listens to the store by itself, so what is typed here
 * redraws none of it, and an answer that arrives redraws nothing here.
 */

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import {
  Braces,
  CircleAlert,
  Download,
  FileText,
  Files,
  Folder,
  FolderMinus,
  FoldVertical,
  Globe,
  MessagesSquare,
  PanelsTopLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
} from "lucide-react";
import { AskCard, answerInWords, ChatChecklist, useOpenAsk } from "@/components/chat/cards";
import type { ChatDialog } from "@/components/chat/chat-dialogs";
import { ChatComposer } from "@/components/chat/composer";
import { useAtlasPorts } from "@/components/chat/hooks/use-atlas-ports";
import { newestOf, useChatFiles } from "@/components/chat/hooks/use-chat-files";
import { useChatPanes } from "@/components/chat/hooks/use-chat-panes";
import { needsKeyFor, useChatTurns } from "@/components/chat/hooks/use-chat-turns";
import { useExtensions } from "@/components/chat/hooks/use-extensions";
import { useFold } from "@/components/chat/hooks/use-fold";
import { MadeFilesProvider } from "@/components/chat/made-card";
import { ChatNav, deleteChat, DELETE_NOTE } from "@/components/chat/nav";
import { ChatFilesPane, isTable } from "@/components/chat/panes/files";
import { Queue } from "@/components/chat/queue";
import { ReplyActionsProvider, type ReplyActions } from "@/components/chat/reply";
import { Greeting, Ideas } from "@/components/chat/start";
import { ChatThread, type Around } from "@/components/chat/thread";
import { conversationIdFromPath, useConversationUrl } from "@/components/chat/use-conversation-url";
import { makeChatVoiceRunner } from "@/components/chat/voice-runner";
import { ThreadActionsProvider, type ThreadActions } from "@/components/conversation/actions";
import { NoticeLine } from "@/components/conversation/notice";
import { Thread } from "@/components/conversation/thread";
import { Empty } from "@/components/page/states";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast, Toaster } from "@/components/ui/toast";
import { Frame } from "@/components/workbench/frame";
import { Header, PaneButtons, usePaneKeys } from "@/components/workbench/header";
import { RenameField } from "@/components/workbench/recents";
import { Workbench, type Pane } from "@/components/workbench/workbench";
import { announce, useAtlasEvent } from "@/lib/atlas-events";
import type { BrowserPage } from "@/lib/browser/address";
import { getModelById } from "@/lib/catalog";
import { resolveModelId } from "@/lib/catalog/resolve";
import { formatArtifactErrors } from "@/lib/chat/artifact-bridge";
import { describeGiveUp } from "@/lib/chat/artifact-repair";
import { admitFiles, parseAttachment, rejectionAttachment } from "@/lib/chat/attachments";
import { applyFold, keepRecentFor, planCompaction } from "@/lib/chat/compact";
import { formatUsd, sessionCostUsd } from "@/lib/chat/cost";
import { downloadText, slugify, toJSON, toMarkdown } from "@/lib/chat/export";
import { measureHealth } from "@/lib/chat/health";
import { dequeue, enqueue, releaseQueue, useQueueStore } from "@/lib/chat/queue";
import { useChatRunStore, waitForRunEnd } from "@/lib/chat/session/run-store";
import { siblingsOf } from "@/lib/chat/tree";
import type { Attachment, WebSource } from "@/lib/chat/types";
import { visualPage } from "@/lib/chat/visual-doc";
import { toRelativePath, toWorkspacePath } from "@/lib/chat/workspace/fs";
import { useDraft } from "@/lib/hooks/use-draft";
import { useOnline } from "@/lib/hooks/use-online";
import { useProviders } from "@/lib/hooks/use-providers";
import { useTTS } from "@/lib/hooks/use-speech";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { useChatStore } from "@/lib/store/chat-store";
import { useIncognitoStore } from "@/lib/store/incognito-store";
import { useKeysStore } from "@/lib/store/keys-store";
import { useMemoryStore } from "@/lib/store/memory-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { useToolSupportStore } from "@/lib/store/tool-support-store";
import { useUIStore } from "@/lib/store/ui-store";
import type { PaneId } from "@/lib/workbench/layout";

// Fetched when they are opened: most chats need none of them.
const PreviewPane = dynamic(() => import("@/components/chat/panes/preview").then((m) => m.PreviewPane), { ssr: false });
const AtlasBrowser = dynamic(() => import("@/components/browser/atlas-browser").then((m) => m.AtlasBrowser), { ssr: false });
const ChatDialogs = dynamic(() => import("@/components/chat/chat-dialogs").then((m) => m.ChatDialogs), { ssr: false });
const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((m) => m.VoiceMode), { ssr: false });

const NO_FILES: Attachment[] = [];
const BLANK_PAGE: BrowserPage = { kind: "search", query: "" };

/** One search with the provider that is set. It never throws, and says why when nothing came back. */
async function searchWeb(query: string, count = 5): Promise<{ sources: WebSource[]; error?: string }> {
  const key = useKeysStore.getState().searchKey;
  try {
    const res = await fetch("/api/v1/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { "x-search-key": key } : {}) },
      body: JSON.stringify({ query, count, provider: useSettingsStore.getState().searchProvider }),
    });
    const j = await res.json();
    return { sources: Array.isArray(j.sources) ? j.sources : [], error: typeof j.error === "string" ? j.error : undefined };
  } catch {
    return { sources: [], error: "The search request did not complete." };
  }
}

export function ChatClient() {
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
  const addMemory = useMemoryStore((s) => s.add);
  const projects = useProjectsStore((s) => s.projects);
  const temporary = useIncognitoStore((s) => s.active);
  const online = useOnline();
  const tts = useTTS();
  const atlasPorts = useAtlasPorts(useSettingsStore((s) => s.atlasTools));

  const activeId = useChatStore((s) => s.activeId);
  const chat = useChatStore((s) => s.conversations.find((c) => c.id === s.activeId));
  const empty = useChatStore((s) => s.messages.length === 0);
  const hydrated = useChatStore((s) => s.hydrated);
  const reading = useChatStore((s) => s.reading !== null && s.reading === s.activeId);
  const pathname = usePathname();
  /** A chat is on its way, so nothing here is new. */
  const opening = reading || (!hydrated && !!conversationIdFromPath(pathname));

  const [dialog, setDialog] = React.useState<ChatDialog | null>(null);
  const [asked, setAsked] = React.useState(false);
  const openDialog = React.useCallback((d: ChatDialog | null) => {
    if (d) setAsked(true);
    setDialog(d);
  }, []);
  const [naming, setNaming] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [voice, setVoice] = React.useState(false);

  // A project can be chosen before there is a chat to put in it.
  const [nextProject, setNextProject] = React.useState<string | null>(null);
  const project = projects.find((p) => p.id === (activeId ? chat?.projectId : nextProject)) ?? null;
  const assignProject = (id: string | null) => {
    if (activeId) void useChatStore.getState().setProject(activeId, id);
    else setNextProject(id);
  };

  const ext = useExtensions();
  const fold = useFold(activeId, keyHeaders);
  const work = useChatFiles(activeId);
  const panes = useChatPanes(activeId);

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
    addMemory,
    incognito: temporary,
    project: project && { id: project.id, instructions: project.instructions, files: project.files.map((f) => ({ name: f.name, text: f.text })) },
    pendingProjectId: nextProject,
    clearPendingProject: () => setNextProject(null),
    connectors: ext.connectors,
    skillCount: ext.skills.length,
    openFile: work.open ?? undefined,
    refreshFiles: work.refresh,
    refreshProduced: work.refreshProduced,
    foldSummary: fold.summaryRef,
    compact: fold.compact,
    stopSummary: fold.stopSummary,
    clearFoldNotice: () => fold.setNotice(null),
    contextUsage,
    atlasPorts,
    search: searchWeb,
    tts,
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
    setNaming(false);
  }, [activeId]);

  const boxKey = activeId ?? "new";
  const [held, setHeld] = React.useState<Record<string, Attachment[]>>({});
  const [beingRead, setBeingRead] = React.useState<string[]>([]);
  const files = held[boxKey] ?? NO_FILES;
  const hold = React.useCallback((key: string, update: (f: Attachment[]) => Attachment[]) => setHeld((h) => ({ ...h, [key]: update(h[key] ?? []) })), []);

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
        hold(key, (f) => [...f, read]);
      }
    } finally {
      setBeingRead((b) => b.toSpliced(b.indexOf(key), 1));
    }
  };

  // Whatever outlives a render reads the present through this.
  const latest = React.useRef({ turns, work, tts, text, runKey });
  latest.current = { turns, work, tts, text, runKey };

  const keyNeeded = providers.loading ? null : !providers.any && !hasKey ? "none" : needsKeyFor(modelId, hasKey, providers.servePaid) ? "model" : null;
  const openAsk = useOpenAsk(runKey);

  const submit = () => {
    const said = text.trim();
    if (openAsk) {
      if (!said) return;
      setText("");
      return answerInWords(runKey, openAsk, said);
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
    if (turns.busy() || turns.settling || !online) return enqueue(runKey, said, sent);
    void turns.send(said, sent);
  };

  // What waits in line goes out one by one, each when the answer before it is really done.
  const line = useQueueStore((s) => s.lines[runKey]);
  const quiet = !streaming && !turns.settling;
  React.useEffect(() => {
    const { turns } = latest.current;
    if (!quiet || !online || keyNeeded || !line?.items.length || line.held || turns.busy()) return;
    const next = dequeue(runKey);
    if (next) void turns.send(next.text, next.attachments);
  }, [quiet, online, keyNeeded, line, runKey]);

  const sendNow = async (id: string) => {
    const key = runKey;
    if (turns.busy()) {
      turns.stop();
      await waitForRunEnd(key);
    }
    if (latest.current.runKey !== key) return releaseQueue(key);
    const now = dequeue(key, id);
    releaseQueue(key);
    if (now) void latest.current.turns.send(now.text, now.attachments);
  };

  /** As if the person had typed it. */
  const say = React.useCallback((t: string) => {
    const { turns, runKey } = latest.current;
    if (turns.busy() || turns.settling || !navigator.onLine) enqueue(runKey, t);
    else void turns.send(t, []);
  }, []);
  const fill = React.useCallback(
    (t: string) => {
      const typed = latest.current.text.trim();
      setText(typed ? `${typed}\n${t}` : t);
      setFocus((n) => n + 1);
    },
    [setText],
  );

  // ── From one chat to another ───────────────────────────────────────────────

  React.useEffect(() => void useChatStore.getState().init(), []);

  // `/chat?model=…`, a link from the pages about models. Read once.
  React.useEffect(() => {
    const id = resolveModelId(new URLSearchParams(window.location.search).get("model"));
    if (id) setModel(id);
  }, [setModel]);

  /**
   * What was running here goes on by itself; what only served this screen stops
   * with it. A temporary chat ends when it is left, and so does its answer.
   */
  const leave = React.useCallback(() => {
    latest.current.turns.stop({ keepTurn: !useIncognitoStore.getState().active });
    latest.current.tts.cancel();
    useUIStore.getState().setMobileNavOpen(false);
  }, []);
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
  const open = React.useCallback(
    (id: string) => {
      if (id === useChatStore.getState().activeId) return useUIStore.getState().setMobileNavOpen(false);
      leave();
      // Whatever is said in a saved chat is saved.
      useIncognitoStore.getState().set(false);
      void useChatStore.getState().select(id);
    },
    [leave],
  );
  useAtlasEvent("new", newChat);
  useConversationUrl(open);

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
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented || !latest.current.turns.busy()) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      if ((e.target as HTMLElement | null)?.tagName === "INPUT") return;
      latest.current.turns.stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── What can be done with a reply ──────────────────────────────────────────

  const { show, showWork } = panes;

  /** The file being read in the Files pane, and the page the Browser pane was sent to. */
  const [openPath, setOpenPath] = React.useState<string | null>(null);
  const [page, setPage] = React.useState<BrowserPage>(BLANK_PAGE);
  React.useEffect(() => setOpenPath(null), [activeId]);

  /** A file of this chat, in the pane that shows it best, and as one reply left it when that is asked. */
  const openWork = React.useCallback(
    (path: string, messageId?: string) => {
      const { work } = latest.current;
      if (isTable(path) || work.produced.some((f) => f.path === path)) {
        setOpenPath(path);
        return show("files");
      }
      if (messageId) work.lookAt(path, messageId);
      else work.look(path);
      show("preview");
    },
    [show],
  );

  const canAct = !streaming;
  const replyActions = React.useMemo<ReplyActions>(
    () => ({
      canAct,
      edit: (id, t) => void latest.current.turns.editUser(id, t),
      regenerate: (id, model) => void latest.current.turns.regenerate(id, model),
      secondOpinion: (id, model) => void latest.current.turns.secondOpinion(id, model),
      resume: (id) => void latest.current.turns.resumeInterrupted(id),
      carryOn: (id) => void latest.current.turns.continueTurn(id),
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
      openMade: openWork,
      openSettings: () => openDialog("settings"),
      tts,
    }),
    [canAct, tts, openWork, openDialog],
  );

  // ── Panes ──────────────────────────────────────────────────────────────────

  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);

  const threadActions = React.useMemo<ThreadActions>(
    () => ({
      say,
      fill,
      answerWith: setModel,
      openUrl: (url) => {
        setPage({ kind: "web", url });
        show("browser");
      },
      openFile: (path) => openWork(toRelativePath(path)),
      keep: async (code, title) => {
        await latest.current.work.keep(`${slugify(title) || "drawing"}.html`, visualPage(code, title), title);
        show("preview");
      },
    }),
    [say, fill, setModel, show, openWork],
  );

  // Something was made while this answer is written: worth seeing, once.
  const made = work.any;
  const had = React.useRef({ id: activeId, made });
  React.useEffect(() => {
    const before = had.current;
    had.current = { id: activeId, made };
    if (made && !before.made && before.id === activeId && latest.current.turns.busy()) showWork();
  }, [made, activeId, showWork]);

  const fix = React.useCallback((errors: string[]) => say(formatArtifactErrors(errors)), [say]);
  const busy = streaming || turns.settling || !!checking;
  const { files: kept, reads, open: openFile, picked, version, maker, look, keep, restore } = work;
  const preview = React.useMemo(
    () => (
      <PreviewPane
        conversationId={activeId}
        files={kept}
        reads={reads}
        path={openFile}
        picked={picked}
        version={version}
        onLook={look}
        busy={busy}
        onRestore={(path, number) => void restore(path, number)}
        onKeep={(path, code) => void keep(path, code).then(() => announce(`Saved ${path}`))}
        onAsk={say}
        onFix={fix}
        // Merged, never replaced: an empty report is a page that just loaded, not one that works.
        onErrors={(errors) => {
          if (!maker) return;
          const known = useChatStore.getState().tree.nodes[maker]?.artifactErrors ?? [];
          const all = [...new Set([...known, ...errors])];
          if (all.length !== known.length) useChatStore.getState().patchMessage(maker, { artifactErrors: all });
        }}
        onCopy={async () => {
          const s = useChatStore.getState();
          if (!s.activeId || !(await s.startFromFiles(s.activeId))) return;
          show("preview");
          toast("Copied into a new chat");
        }}
      />
    ),
    [activeId, kept, reads, openFile, version, look, busy, restore, keep, say, fix, maker, show],
  );

  const texts = React.useMemo(() => kept.map((f) => ({ path: f.path, text: newestOf(f).code })), [kept]);
  const fileCount = texts.length + work.produced.length;

  const list = React.useMemo<Pane[]>(
    () => [
      { id: "preview", title: "Preview", icon: PanelsTopLeft, keep: true, body: () => preview },
      {
        id: "browser",
        title: "Browser",
        icon: Globe,
        keep: true,
        keys: "Ctrl+Shift+B",
        body: () => <AtlasBrowser project={null} start={page} origin={origin} head="" />,
      },
      {
        id: "files",
        title: "Files",
        icon: Files,
        keys: "Ctrl+Shift+F",
        badge: fileCount ? <span className="tnum text-2xs text-muted-foreground">{fileCount}</span> : undefined,
        body: () => (
          <ChatFilesPane
            conversationId={activeId}
            texts={texts}
            produced={work.produced}
            open={openPath}
            onOpen={setOpenPath}
            onPreview={openWork}
          />
        ),
      },
    ],
    [preview, page, origin, activeId, texts, fileCount, work.produced, openPath, openWork],
  );
  usePaneKeys(panes.layoutKey, list);

  // ── Around the message box ─────────────────────────────────────────────────

  /** Whether the start of this chat could be summed up. Looked at when an answer has ended. */
  const [canFold, setCanFold] = React.useState(false);
  React.useEffect(() => {
    if (quiet) setCanFold(!!planCompaction(useChatStore.getState().messages, keepRecentFor(getModelById(modelId)?.contextWindow)));
  }, [quiet, activeId, empty, modelId, fold.notice]);

  const exportAs = (kind: "html" | "md" | "json") => {
    const { conversations, activeId: id, messages } = useChatStore.getState();
    const conv = conversations.find((c) => c.id === id);
    if (!conv || !messages.length) return;
    if (kind === "html") return void import("@/components/chat/export-html").then((m) => m.exportHtml(conv, messages));
    const name = slugify(conv.title);
    if (kind === "md") downloadText(`${name}.md`, toMarkdown(conv, messages), "text/markdown");
    else downloadText(`${name}.json`, toJSON(conv, messages), "application/json");
  };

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
                      const errors = turns.repair!.surviving;
                      turns.setRepair(null);
                      fix(errors);
                    },
                  },
                ]
          }
          onDismiss={() => turns.setRepair(null)}
        >
          {describeGiveUp(turns.repair)}
        </NoticeLine>
      )}
      <ChatChecklist chat={runKey} />
      <AskCard chat={runKey} remember={ext.remember} />
      <Queue
        chat={runKey}
        offline={!online}
        onSendNow={(id) => void sendNow(id)}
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

  const thread = (
    <Thread
      turns={!empty ? <ChatThread runKey={runKey} around={around} /> : opening ? <div /> : null}
      resetKey={activeId ?? "new"}
      running={streaming || !!checking}
      greeting={<Greeting temporary={temporary} copy={!!activeId} />}
      suggestions={!activeId && <Ideas temporary={temporary} onPick={say} />}
      onFiles={(dropped) => void addFiles(Array.from(dropped))}
      above={above}
      composer={
        <ChatComposer
          value={text}
          onChange={setText}
          onSend={submit}
          running={streaming && !openAsk}
          onStop={() => turns.stop()}
          placeholder={placeholder}
          focusKey={`${activeId}:${editing}:${focus}`}
          attachments={files}
          onFiles={(added) => void addFiles(added)}
          onRemoveAttachment={(id) => hold(boxKey, (f) => f.filter((a) => a.id !== id))}
          reading={beingRead.includes(boxKey)}
          fresh={empty}
          project={project}
          onProject={assignProject}
          skills={ext.skills}
          onOpen={openDialog}
          editing={!!editing}
          onEditLast={() => {
            const last = useChatStore.getState().messages.findLast((m) => m.role === "user");
            if (!last) return;
            setEditing(last.id);
            setText(last.content);
          }}
          onCancelEdit={() => {
            setEditing(null);
            setText("");
          }}
          onVoice={() => setVoice(true)}
          onNew={newChat}
          temporary={temporary}
          onTemporary={() => startOver(!temporary)}
          onExport={empty ? undefined : () => exportAs("html")}
          onSummarise={canFold ? () => void fold.compact(false) : undefined}
          offline={!online}
          keyNeeded={keyNeeded}
        />
      }
    />
  );

  /** What is said in voice mode is an ordinary message of this chat. */
  const voiceRunner = React.useMemo(
    () =>
      makeChatVoiceRunner({
        send: (t) => latest.current.turns.send(t, [], { voice: true }),
        stop: () => latest.current.turns.stop(),
        subscribe: (listener) => useChatStore.subscribe((s) => listener(s.messages.at(-1))),
        lastMessage: () => useChatStore.getState().messages.at(-1),
      }),
    [],
  );

  // ── The screen ─────────────────────────────────────────────────────────────

  return (
    <Frame nav={<ChatNav onNew={newChat} onOpen={open} onDialog={openDialog} />}>
      <Header
        title={chat?.title ?? null}
        field={
          naming &&
          chat && (
            <RenameField
              label="Chat name"
              value={chat.title}
              className="max-w-xs"
              onDone={(v) => {
                setNaming(false);
                if (v && v !== chat.title) void useChatStore.getState().rename(chat.id, v);
              }}
            />
          )
        }
        menu={
          chat && (
            <>
              {/* After the menu has closed: it hands the focus back as it goes, and that would end the naming. */}
              <DropdownMenuItem onSelect={() => setTimeout(() => setNaming(true), 0)}>
                <Pencil /> Rename
              </DropdownMenuItem>
              {!chat.temporary && (
                <DropdownMenuItem onSelect={() => void useChatStore.getState().togglePin(chat.id)}>
                  {chat.pinned ? <PinOff /> : <Pin />} {chat.pinned ? "Unpin" : "Pin"}
                </DropdownMenuItem>
              )}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Folder className="text-muted-foreground" /> Move to a project
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-60">
                  {projects.slice(0, 8).map((p) => (
                    <DropdownMenuItem key={p.id} disabled={p.id === project?.id} onSelect={() => assignProject(p.id)}>
                      <Folder /> <span className="truncate">{p.name}</span>
                    </DropdownMenuItem>
                  ))}
                  {projects.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem onSelect={() => openDialog("projects")}>
                    <Plus /> {projects.length ? "New project and more" : "New project"}
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {!empty && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Download className="text-muted-foreground" /> Export
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-52">
                    <DropdownMenuItem onSelect={() => exportAs("html")}>
                      <Globe /> As a web page
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => exportAs("md")}>
                      <FileText /> As text (Markdown)
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => exportAs("json")}>
                      <Braces /> As data (JSON)
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {canFold && (
                <DropdownMenuItem onSelect={() => void fold.compact(false)}>
                  <FoldVertical /> Sum up the start
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-danger focus:text-danger" onSelect={() => setDeleting(true)}>
                <Trash2 className="!text-danger" /> Delete
              </DropdownMenuItem>
              <Spent />
            </>
          )
        }
        hint={
          chat &&
          project && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Project: ${project.name}`}
                  className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-surface-2"
                >
                  <Folder className="size-4 shrink-0" aria-hidden />
                  <span className="hidden truncate sm:block">{project.name}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60">
                <DropdownMenuItem onSelect={() => openDialog("projects")}>
                  <FileText /> Instructions and files
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => assignProject(null)}>
                  <FolderMinus /> Take this chat out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        <PaneButtons layoutKey={panes.layoutKey} panes={list} primary={made ? WITH_PREVIEW : ON_BAR} />
      </Header>
      <ThreadActionsProvider value={threadActions}>
        <ReplyActionsProvider value={replyActions}>
          <MadeFilesProvider value={kept}>
            <Workbench layoutKey={panes.layoutKey} thread={thread} threadTitle="Chat" threadIcon={MessagesSquare} panes={list} />
          </MadeFilesProvider>
        </ReplyActionsProvider>
      </ThreadActionsProvider>

      {asked && (
        <ChatDialogs
          open={dialog}
          onOpenChange={openDialog}
          onSkillsChanged={ext.refreshSkills}
          onConnectorsChanged={ext.refreshConnectors}
          activeProjectId={project?.id ?? null}
          onAssignProject={assignProject}
          onUsePrompt={(t) => {
            fill(t);
            setDialog(null);
          }}
          onAttach={(a) => {
            hold(boxKey, (f) => [...f, a]);
            setDialog(null);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this chat?"
        description={
          <>
            “{chat?.title}” {DELETE_NOTE} This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          setDeleting(false);
          if (chat) void deleteChat(chat.id);
        }}
      />
      <Toaster />
      {voice &&
        createPortal(
          <>
            <VoiceMode open onClose={() => setVoice(false)} runTurn={voiceRunner} />
            {/* Its screen covers the chat, and what needs a yes must not wait unseen under it. */}
            {openAsk && (
              <div className="fixed inset-x-4 bottom-40 z-[60] mx-auto max-w-xl">
                <AskCard chat={runKey} remember={ext.remember} />
              </div>
            )}
          </>,
          document.body,
        )}
    </Frame>
  );
}

const ON_BAR: readonly PaneId[] = ["browser", "files"];
const WITH_PREVIEW: readonly PaneId[] = ["preview", ...ON_BAR];

/** What this chat has cost so far. Added up when the menu is opened. */
function Spent() {
  const [usd] = React.useState(() => sessionCostUsd(useChatStore.getState().messages));
  if (usd <= 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="tnum font-normal text-muted-foreground">{formatUsd(usd)} spent in this chat</DropdownMenuLabel>
    </>
  );
}
