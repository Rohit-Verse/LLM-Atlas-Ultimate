"use client";

/**
 * Chat, put together: the conversation, and the panes around it. The list of
 * chats is in the menu, `components/chat/recents.tsx`.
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
import { Braces, Download, FileDiff, FileText, Files, Folder, FolderMinus, FoldVertical, Globe, Layers, ListChecks, MessageCircleQuestion, MessagesSquare, PanelsTopLeft, Pencil, Pin, PinOff, Plus, SquareTerminal, Trash2 } from "lucide-react";
import { AskCard, listed, START, startPlan, useOpenAsk } from "@/components/chat/cards";
import { ChatComposer } from "@/components/chat/composer";
import { newestOf, useAttached } from "@/components/chat/hooks/use-chat-files";
import { useChatPanes } from "@/components/chat/hooks/use-chat-panes";
import { lastAsked, useConversation, useReplyActions, useVoiceRunner } from "@/components/chat/hooks/use-conversation";
import { MadeFilesProvider } from "@/components/chat/made-card";
import { deleteChat, DELETE_NOTE } from "@/components/chat/recents";
import { ChatChangesPane } from "@/components/chat/panes/changes";
import { ChatFilesPane } from "@/components/chat/panes/files";
import { ReplyActionsProvider } from "@/components/chat/reply";
import { Greeting, Ideas } from "@/components/chat/start";
import { ChatThread } from "@/components/chat/thread";
import { conversationIdFromPath, useConversationUrl } from "@/components/chat/use-conversation-url";
import { ThreadActionsProvider, useThreadActions, type ThreadActions } from "@/components/conversation/actions";
import { Thread } from "@/components/conversation/thread";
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
import { toast } from "@/components/ui/toast";
import { Header, PaneButtons, usePaneKeys } from "@/components/workbench/header";
import { RenameField } from "@/components/workbench/recents";
import { Workbench, roomBeside, type Pane } from "@/components/workbench/workbench";
import { announce } from "@/lib/atlas-events";
import type { BrowserPage } from "@/lib/browser/address";
import { getModelById } from "@/lib/catalog";
import { resolveModelId } from "@/lib/catalog/resolve";
import { formatUsd, sessionCostUsd } from "@/lib/chat/cost";
import { downloadText, slugify, toJSON, toMarkdown } from "@/lib/chat/export";
import { isTable } from "@/lib/chat/file-kinds";
import { visualPage } from "@/lib/chat/visual-doc";
import { toRelativePath } from "@/lib/chat/workspace/fs";
import type { Carry } from "@/lib/chat/carry";
import { BackgroundPane } from "@/components/background/background-pane";
import { jobsOf, stopJob, useJobsStore } from "@/lib/work/jobs";
import { answerAsk } from "@/lib/chat/session/asks";
import { sideOfChat } from "@/lib/chat/side";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { useLandscape } from "@/lib/relief/stage";
import { chatAtlasBus, chatTerminals } from "@/lib/chat/shell/terminals";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import { useChatStore } from "@/lib/store/chat-store";
import { useIncognitoStore } from "@/lib/store/incognito-store";
import { useLoadedSoon } from "@/lib/hooks/use-loaded-soon";
import { usePanels } from "@/lib/store/panels-store";
import { useUIStore } from "@/lib/store/ui-store";
import { ToCode } from "@/components/handoff/to-code";
import { NewProject } from "@/components/projects/new-project";
import { useGo } from "@/components/workbench/use-go";
import { projectPageHref } from "@/lib/projects/links";
import { planText, studied } from "@/lib/research/study";
import { useSurfaceApi } from "@/lib/workbench/surfaces";
import { isShown, type PaneId } from "@/lib/workbench/layout";
import { keyFor, layoutOf, useWorkbench } from "@/lib/workbench/store";
import type { PointedAt } from "@/lib/workbench/context";

// Fetched when they are opened: most chats need none of them.
/** What is not in sight at first. It comes once the conversation is there. */
const load = {
  preview: () => import("@/components/chat/panes/preview"),
  browser: () => import("@/components/browser/atlas-browser"),
  side: () => import("@/components/side/side-pane"),
  plan: () => import("@/components/plan/plan-pane"),
  terminal: () => import("@/components/terminal/terminal-pane"),
};
const SOON = Object.values(load);
const PreviewPane = dynamic(() => load.preview().then((m) => m.PreviewPane), { ssr: false });
const AtlasBrowser = dynamic(() => load.browser().then((m) => m.AtlasBrowser), { ssr: false });
const SidePane = dynamic(() => load.side().then((m) => m.SidePane), { ssr: false });
const PlanPane = dynamic(() => load.plan().then((m) => m.PlanPane), { ssr: false });
const TerminalPane = dynamic(() => load.terminal().then((m) => m.TerminalPane), { ssr: false });
const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((m) => m.VoiceMode), { ssr: false });

/** What was pointed at in a page goes into the message, as something that can be taken out again. */
function point(what: PointedAt) {
  const { id, label: name, text } = what;
  usePanels.getState().intoMessage?.({ attachment: { id, name, text, kind: "text", mime: "text/plain", size: text.length, pointed: what.comment ? "comment" : "at" } });
  // After a comment comes the next one, not the message.
  if (what.comment) return void toast("Added to your message");
  // A narrow window shows one thing at a time, and now that is the message.
  useWorkbench.getState().showPane(keyFor("chat", useChatStore.getState().activeId), "thread");
}

const TERMINAL_NOTES = {
  waiting: "The terminal works on the files of a chat, and this one has not begun. Say something first.",
  starting: "Opening the terminal.",
  none: "The terminal could not be loaded. Check your connection and reload the page.",
};
const BLANK_PAGE: BrowserPage = { kind: "search", query: "" };

export function ChatClient({ children }: { /** The page of the address, which draws nothing. */ children?: React.ReactNode }) {
  const c = useConversation();
  const { activeId, chat, empty, temporary, projects, project, assignProject, work, runKey, openAsk, takeComments, latest, say, fill, fix, leave, newChat } = c;
  const setModel = useUIStore((s) => s.setActiveModel);
  const pathname = usePathname();
  /** A chat is on its way, so nothing here is new. */
  const opening = c.reading || (!c.hydrated && !!conversationIdFromPath(pathname));
  const panes = useChatPanes(activeId);

  const [newProject, setNewProject] = React.useState(false);
  const [handing, setHanding] = React.useState(false);
  const { go } = useGo();
  const [naming, setNaming] = React.useState(false);
  React.useEffect(() => setNaming(false), [activeId]);
  const [deleting, setDeleting] = React.useState(false);
  const voice = usePanels((s) => s.voice);
  const setVoice = usePanels((s) => s.setVoice);

  // ── From one chat to another ───────────────────────────────────────────────

  // `/chat?model=…`, a link from the pages about models. Read once.
  React.useEffect(() => {
    const id = resolveModelId(new URLSearchParams(window.location.search).get("model"));
    if (id) setModel(id);
  }, [setModel]);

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
  // What a page gave this chat to begin with. Into the box once the new chat has one.
  const [brought, setBrought] = React.useState<Carry | null>(null);
  React.useEffect(() => {
    if (!brought || activeId) return;
    const put = usePanels.getState().intoMessage;
    for (const attachment of brought.files ?? []) put?.({ attachment });
    if (brought.draft) put?.({ text: brought.draft });
    setBrought(null);
  }, [brought, activeId]);
  /**
   * Asked on another page. It waits until the saved chats are read and there is
   * a model to ask: on a page just loaded neither is so yet. If that takes too
   * long it goes in the box, where it is not lost.
   */
  const [question, setQuestion] = React.useState<{ text: string; files?: Carry["files"] } | null>(null);
  const chosen = useUIStore((s) => !!s.activeModelId);
  const ready = c.hydrated && chosen;
  React.useEffect(() => {
    if (!question) return;
    if (ready) {
      setQuestion(null);
      say(question.text, question.files);
      return;
    }
    const late = setTimeout(() => {
      setQuestion(null);
      setBrought({ draft: question.text, files: question.files });
    }, 10_000);
    return () => clearTimeout(late);
  }, [question, ready, say]);
  // Before the address is read: what was asked for elsewhere comes first.
  useSurfaceApi("chat", {
    startNew: (said, carry) => {
      newChat();
      if (carry?.project) c.startIn(carry.project);
      if (said || carry?.begin) setQuestion({ text: said ?? "", files: carry?.files });
      else if (carry) setBrought(carry);
    },
    open,
  });
  useConversationUrl(open);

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
    [show, latest],
  );

  const replyActions = useReplyActions(c, { openMade: openWork });

  // ── Panes ──────────────────────────────────────────────────────────────────

  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);

  // A plan is read where there is room for it.
  const planShown = useWorkbench((s) => isShown(layoutOf(s, panes.layoutKey), "plan") && roomBeside());
  const planned = openAsk?.kind === "plan";
  React.useEffect(() => {
    if (planned && roomBeside()) show("plan");
  }, [planned, show]);

  const threadActions = React.useMemo<ThreadActions>(
    () => ({
      say,
      fill,
      answerWith: setModel,
      takeComments,
      openPlan: () => show("plan"),
      planShown,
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
    [say, fill, setModel, show, openWork, planShown, takeComments],
  );

  // Something was made while this answer is written: worth seeing, once.
  const made = work.any;
  const had = React.useRef({ id: activeId, made });
  React.useEffect(() => {
    const before = had.current;
    had.current = { id: activeId, made };
    if (made && !before.made && before.id === activeId && latest.current.turns.busy()) showWork();
  }, [made, activeId, showWork]);

  const { busy } = c;
  const { files: kept, reads, open: openFile, picked, version, maker, look, keep, remove, restore } = work;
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
        onPoint={point}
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
    [activeId, kept, reads, openFile, picked, version, look, busy, restore, keep, say, fix, maker, show],
  );

  const texts = React.useMemo(() => kept.map((f) => ({ path: f.path, text: newestOf(f).code })), [kept]);
  const attached = useAttached();
  const fileCount = texts.length + work.produced.length + attached.length;

  /** A command in the terminal changed files: read them again, if they are the ones on screen. */
  const changedInTerminal = React.useCallback((chat: string) => {
    if (useChatStore.getState().activeId !== chat) return;
    latest.current.work.refresh();
    latest.current.work.refreshProduced();
  }, [latest]);

  const live = useJobsStore((s) => jobsOf(`chat:${runKey}`)(s).filter((j) => j.state === "running").length);
  useLoadedSoon(SOON);
  const list = React.useMemo<Pane[]>(
    () => [
      { id: "preview", title: "Preview", icon: PanelsTopLeft, keep: true, body: () => preview },
      {
        id: "browser",
        title: "Browser",
        icon: Globe,
        keep: true,
        keys: "Ctrl+Shift+B",
        body: () => <AtlasBrowser project={null} start={page} origin={origin} head="" onPoint={point} />,
      },
      {
        id: "changes",
        title: "Changes",
        icon: FileDiff,
        keys: "Ctrl+Shift+D",
        body: () => <ChatChangesPane files={kept} maker={maker} busy={busy} onPoint={point} onKeep={(path, code) => keep(path, code, undefined, true)} onRemove={remove} onShowFile={openWork} />,
      },
      {
        id: "terminal",
        title: "Terminal",
        icon: SquareTerminal,
        keep: true,
        keys: "Ctrl+`",
        body: ({ shown }) => (
          <TerminalPane key={activeId} terminals={chatTerminals(activeId, changedInTerminal)} atlas={chatAtlasBus(activeId)} shown={shown} onPoint={point} notes={TERMINAL_NOTES} />
        ),
      },
      { id: "side", title: "Side chat", icon: MessageCircleQuestion, keep: true, keys: "Ctrl+;", body: () => <ChatSidePane chat={activeId} /> },
      {
        id: "tasks",
        title: "Background",
        icon: Layers,
        badge: live ? <span className="tnum text-2xs text-muted-foreground">{live}</span> : undefined,
        body: () => <ChatBackgroundPane chat={runKey} />,
      },
      { id: "plan", title: "Plan", icon: ListChecks, body: ({ alone }) => <ChatPlanPane chat={runKey} alone={alone} /> },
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
            attached={attached}
            open={openPath}
            onOpen={setOpenPath}
            onPreview={openWork}
          />
        ),
      },
    ],
    [preview, page, origin, activeId, texts, fileCount, work.produced, attached, openPath, openWork, kept, maker, busy, keep, remove, changedInTerminal, runKey, live],
  );
  usePaneKeys(panes.layoutKey, list);

  // ── Around the message box ─────────────────────────────────────────────────

  const exportAs = (kind: "html" | "md" | "json") => {
    const { conversations, activeId: id, messages } = useChatStore.getState();
    const conv = conversations.find((c) => c.id === id);
    if (!conv || !messages.length) return;
    if (kind === "html") return void import("@/components/chat/export-html").then((m) => m.exportHtml(conv, messages));
    const name = slugify(conv.title);
    if (kind === "md") downloadText(`${name}.md`, toMarkdown(conv, messages, (id) => getModelById(id ?? "")?.name ?? id ?? "Atlas"), "text/markdown");
    else downloadText(`${name}.json`, toJSON(conv, messages), "application/json");
  };

  // What is said in a temporary chat is not kept anywhere, and Code keeps its tasks.
  const toCode = chat && !empty && !chat.temporary ? () => setTimeout(() => setHanding(true), 0) : undefined;
  const along = React.useMemo(() => [...new Set([...attached.map((a) => a.name), ...work.produced.map((f) => f.path), ...texts.map((t) => t.path)])], [attached, work.produced, texts]);

  const untouched = empty && !opening && !question && !c.streaming;
  // What is not kept says so by being plain.
  useLandscape(untouched && !temporary ? "chat" : null);

  const thread = (
    <Thread
      turns={!empty ? <ChatThread runKey={runKey} around={c.around} /> : untouched ? null : <div />}
      resetKey={activeId ?? "new"}
      running={c.streaming || !!c.around.checking}
      greeting={<Greeting temporary={temporary} copy={!!activeId} />}
      suggestions={!activeId && <Ideas temporary={temporary} onPick={say} />}
      onFiles={(dropped) => void c.addFiles(Array.from(dropped))}
      above={c.above}
      composer={
        <ChatComposer
          {...c.box}
          onNewProject={() => setNewProject(true)}
          onVoice={() => setVoice(true)}
          onExport={empty ? undefined : () => exportAs("html")}
          onCode={toCode}
        />
      }
    />
  );

  const voiceRunner = useVoiceRunner(c);

  // ── The screen ─────────────────────────────────────────────────────────────

  return (
    <>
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
                  <DropdownMenuItem onSelect={() => setNewProject(true)}>
                    <Plus /> New project
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {toCode && (
                <DropdownMenuItem onSelect={toCode}>
                  <SquareTerminal /> Continue in Code
                </DropdownMenuItem>
              )}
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
              {c.canFold && (
                <DropdownMenuItem onSelect={() => void c.fold.compact(false)}>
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
                <DropdownMenuItem onSelect={() => go(projectPageHref(project.id))}>
                  <FileText /> Instructions, files and more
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

      {activeId && <ToCode open={handing} onOpenChange={setHanding} chatId={activeId} files={along} project={project?.name} busy={busy} />}
      <NewProject open={newProject} onOpenChange={setNewProject} onMade={assignProject} />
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
      {voice &&
        createPortal(
          <>
            <VoiceMode open onClose={() => setVoice(false)} runTurn={voiceRunner} near={lastAsked()} />
            {/* Its screen covers the chat, and what needs a yes must not wait unseen under it. */}
            {openAsk && (
              <div className="fixed inset-x-4 bottom-40 z-[60] mx-auto max-w-xl">
                <AskCard chat={runKey} remember={c.ext.remember} />
              </div>
            )}
          </>,
          document.body,
        )}
      {children}
    </>
  );
}

const ON_BAR: readonly PaneId[] = ["browser", "files"];
const WITH_PREVIEW: readonly PaneId[] = ["preview", "browser", "changes", "files"];

function ChatBackgroundPane({ chat }: { chat: string }) {
  return <BackgroundPane jobs={useJobsStore(jobsOf(`chat:${chat}`))} onStop={stopJob} />;
}

function ChatSidePane({ chat }: { chat: string | null }) {
  const modelId = useUIStore((s) => s.activeModelId);
  const headers = useUserKeyHeaders();
  return <SidePane chat={chat && `chat:${chat}`} work={() => sideOfChat(chat!, modelId, headers)} onPoint={point} />;
}

/** The plan that waits for a yes, or the last one that got it, and how far it is. */
function ChatPlanPane({ chat, alone }: { chat: string; alone: boolean }) {
  const ask = useOpenAsk(chat);
  const open = ask?.kind === "plan" ? ask : null;
  const { takeComments } = useThreadActions();
  const said = useChatStore((s) => s.messages.findLast((m) => m.plan || m.research));
  const now = useChatRunStore((s) => s.side[chat]?.research);
  // What research set out to find is its plan, while it looks and afterwards.
  const live = now && !now.done && now.questions.length ? now : null;
  const study = live ?? said?.research;
  const items = React.useMemo(() => (study ? studied(study, !live) : listed(said?.todos ?? [])), [study, live, said?.todos]);
  return (
    <PlanPane
      plan={open?.plan ?? (study ? planText(study.questions.map((text) => ({ text }))) : said?.plan) ?? null}
      waiting={!!open}
      alone={alone}
      items={items}
      choices={START}
      onApprove={(_, plan) => open && startPlan(chat, open, plan, takeComments?.().text)}
      onKeepPlanning={() => open && answerAsk(chat, open, { approved: false })}
      onPoint={point}
    />
  );
}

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
