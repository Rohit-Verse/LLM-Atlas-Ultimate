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
import { ChatComposer } from "@/components/chat/composer";
import { useAtlasPorts } from "@/components/chat/hooks/use-atlas-ports";
import { newestOf, useAttached, useChatFiles } from "@/components/chat/hooks/use-chat-files";
import { useChatPanes } from "@/components/chat/hooks/use-chat-panes";
import { useConversation, useReplyActions, useVoiceRunner } from "@/components/chat/hooks/use-conversation";
import { needsKeyFor, useChatTurns } from "@/components/chat/hooks/use-chat-turns";
import { useExtensions } from "@/components/chat/hooks/use-extensions";
import { useFold } from "@/components/chat/hooks/use-fold";
import { MadeFilesProvider } from "@/components/chat/made-card";
import { deleteChat, DELETE_NOTE } from "@/components/chat/recents";
import { ChatFilesPane } from "@/components/chat/panes/files";
import { Queue } from "@/components/chat/queue";
import { ReplyActionsProvider, type ReplyActions } from "@/components/chat/reply";
import { Greeting, Ideas } from "@/components/chat/start";
import { ChatThread, type Around } from "@/components/chat/thread";
import { conversationIdFromPath, conversationPath, useConversationUrl } from "@/components/chat/use-conversation-url";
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
import { toast } from "@/components/ui/toast";
import { Header, PaneButtons, usePaneKeys } from "@/components/workbench/header";
import { RenameField } from "@/components/workbench/recents";
import { Workbench, type Pane } from "@/components/workbench/workbench";
import { announce } from "@/lib/atlas-events";
import type { BrowserPage } from "@/lib/browser/address";
import { getModelById } from "@/lib/catalog";
import { resolveModelId } from "@/lib/catalog/resolve";
import { askToFix } from "@/lib/chat/artifact-bridge";
import { describeGiveUp } from "@/lib/chat/artifact-repair";
import { admitFiles, parseAttachment, rejectionAttachment, withOwnName } from "@/lib/chat/attachments";
import { applyFold, keepRecentFor, planCompaction } from "@/lib/chat/compact";
import { formatUsd, sessionCostUsd } from "@/lib/chat/cost";
import { downloadText, slugify, toJSON, toMarkdown } from "@/lib/chat/export";
import { isTable } from "@/lib/chat/file-kinds";
import { measureHealth } from "@/lib/chat/health";
import { enqueue, useQueueStore } from "@/lib/chat/queue";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import { siblingsOf } from "@/lib/chat/tree";
import type { Attachment } from "@/lib/chat/types";
import { visualPage } from "@/lib/chat/visual-doc";
import { toRelativePath, toWorkspacePath } from "@/lib/chat/workspace/fs";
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
import { useProjectsStore } from "@/lib/store/projects-store";
import { usePanels } from "@/lib/store/panels-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { useToolSupportStore } from "@/lib/store/tool-support-store";
import { useUIStore } from "@/lib/store/ui-store";
import { notify } from "@/lib/workbench/activity";
import { useSurfaceApi } from "@/lib/workbench/surfaces";
import type { PaneId } from "@/lib/workbench/layout";

// Fetched when they are opened: most chats need none of them.
const PreviewPane = dynamic(() => import("@/components/chat/panes/preview").then((m) => m.PreviewPane), { ssr: false });
const AtlasBrowser = dynamic(() => import("@/components/browser/atlas-browser").then((m) => m.AtlasBrowser), { ssr: false });
const ProjectsDialog = dynamic(() => import("@/components/chat/projects-dialog").then((m) => m.ProjectsDialog), { ssr: false });
const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((m) => m.VoiceMode), { ssr: false });

const NO_FILES: Attachment[] = [];
const BLANK_PAGE: BrowserPage = { kind: "search", query: "" };

export function ChatClient({ children }: { /** The page of the address, which draws nothing. */ children?: React.ReactNode }) {
  const c = useConversation();
  const { activeId, chat, empty, temporary, projects, project, assignProject, work, runKey, openAsk, latest, say, fill, fix, leave, newChat, startOver } = c;
  const setModel = useUIStore((s) => s.setActiveModel);
  const pathname = usePathname();
  /** A chat is on its way, so nothing here is new. */
  const opening = c.reading || (!c.hydrated && !!conversationIdFromPath(pathname));
  const panes = useChatPanes(activeId);

  const [choosing, setChoosing] = React.useState(false);
  const [asked, setAsked] = React.useState(false);
  const chooseProject = React.useCallback(() => {
    setAsked(true);
    setChoosing(true);
  }, []);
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
  // Before the address is read: what was asked for elsewhere comes first.
  useSurfaceApi("chat", {
    startNew: (said) => {
      newChat();
      if (said) say(said);
    },
    open,
    projects: chooseProject,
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

  const { busy } = c;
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
  const attached = useAttached();
  const fileCount = texts.length + work.produced.length + attached.length;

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
            attached={attached}
            open={openPath}
            onOpen={setOpenPath}
            onPreview={openWork}
          />
        ),
      },
    ],
    [preview, page, origin, activeId, texts, fileCount, work.produced, attached, openPath, openWork],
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

  const thread = (
    <Thread
      turns={!empty ? <ChatThread runKey={runKey} around={c.around} /> : opening ? <div /> : null}
      resetKey={activeId ?? "new"}
      running={c.streaming || !!c.around.checking}
      greeting={<Greeting temporary={temporary} copy={!!activeId} />}
      suggestions={!activeId && <Ideas temporary={temporary} onPick={say} />}
      onFiles={(dropped) => void c.addFiles(Array.from(dropped))}
      above={c.above}
      composer={
        <ChatComposer
          {...c.box}
          onProjects={chooseProject}
          onVoice={() => setVoice(true)}
          onExport={empty ? undefined : () => exportAs("html")}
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
                  <DropdownMenuItem onSelect={() => chooseProject()}>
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
                <DropdownMenuItem onSelect={() => chooseProject()}>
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

      {asked && <ProjectsDialog open={choosing} onOpenChange={setChoosing} activeProjectId={project?.id ?? null} onAssign={assignProject} />}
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
            <VoiceMode open onClose={() => setVoice(false)} runTurn={voiceRunner} />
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
