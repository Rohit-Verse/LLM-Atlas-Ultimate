"use client";

/** One project, open: the conversation about it, and the panes around it. */

import * as React from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  CornerUpLeft,
  Download,
  FileDiff,
  Folder,
  FolderGit2,
  GitBranch,
  Globe,
  Layers,
  ListChecks,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Settings2,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { ApprovalCard, Checklist, PlanCard, QuestionCard } from "@/components/conversation/cards";
import { ThreadActionsProvider, useThreadActions, type ThreadActions } from "@/components/conversation/actions";
import { Suggestion, Thread } from "@/components/conversation/thread";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { Header, PaneButtons, usePaneKeys } from "@/components/workbench/header";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { useGo } from "@/components/workbench/use-go";
import { RenameField } from "@/components/workbench/recents";
import { Workbench, mayComeUp, roomBeside, type Pane } from "@/components/workbench/workbench";
import { CodeComposer } from "@/components/code/composer";
import { ConnectComputer } from "@/components/computer/connect";
import { connectFolder } from "@/lib/code/project/connect";
import { BackgroundPane } from "@/components/background/background-pane";
import { sideOfTask } from "@/lib/code/side";
import { jobsOf, stopJob, useJobsStore, type Job } from "@/lib/work/jobs";
import { clearStart, peekStart, useCodeShell } from "@/components/code/shell";
import { Starting } from "@/components/code/starting";
import { CodeThread } from "@/components/code/thread";
import { discuss } from "@/lib/handoff/to-chat";
import type { Handover } from "@/lib/handoff/to-code";
import { useLoadedSoon } from "@/lib/hooks/use-loaded-soon";
import { describeApproval } from "@/lib/code/approval-text";
import { taskHref } from "@/lib/code/links";
import { atlasBus, codeTerminals } from "@/lib/code/terminals";
import { downloadProject } from "@/lib/code/project/actions";
import { renameProject } from "@/lib/projects/actions";
import { projectPageHref } from "@/lib/projects/links";
import { howItRuns } from "@/lib/code/project/run";
import { useDraft } from "@/lib/hooks/use-draft";
import { useUnsentList } from "@/lib/hooks/use-unsent";
import { useIsolation } from "@/lib/hooks/use-isolation";
import { refreshQuota } from "@/lib/hooks/use-quota";
import { useUserKeyHeaders } from "@/lib/hooks/use-user-key-headers";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { usePanels } from "@/lib/store/panels-store";
import { useCodeStore } from "@/lib/store/code-store";
import { keyFor, layoutOf, useWorkbench } from "@/lib/workbench/store";
import { isShown, type PaneId } from "@/lib/workbench/layout";
import { ONLY_COMMENTS, pointedText, type PointedAt } from "@/lib/workbench/context";
import { useAtWork } from "@/lib/browser/stage";

/** What is not in sight at first. It comes once the conversation is there. */
const load = {
  browser: () => import("@/components/code/panes/browser"),
  changes: () => import("@/components/code/panes/changes"),
  files: () => import("@/components/code/panes/files"),
  terminal: () => import("@/components/terminal/terminal-pane"),
  side: () => import("@/components/side/side-pane"),
  plan: () => import("@/components/plan/plan-pane"),
};
const SOON = Object.values(load);
const BrowserPane = dynamic(() => load.browser().then((m) => m.BrowserPane), { ssr: false });
const CodeChangesPane = dynamic(() => load.changes().then((m) => m.CodeChangesPane), { ssr: false });
const FilesPane = dynamic(() => load.files().then((m) => m.FilesPane), { ssr: false });
const TerminalPane = dynamic(() => load.terminal().then((m) => m.TerminalPane), { ssr: false });
const SidePane = dynamic(() => load.side().then((m) => m.SidePane), { ssr: false });
const PlanPane = dynamic(() => load.plan().then((m) => m.PlanPane), { ssr: false });
const PublishDialog = dynamic(() => import("@/components/code/publish-dialog").then((m) => m.PublishDialog), { ssr: false });
const CommitDialog = dynamic(() => import("@/components/code/commit-dialog").then((m) => m.CommitDialog), { ssr: false });

/** The panes with a button of their own; the others are in the menu beside them. */
const ON_BAR: readonly PaneId[] = ["browser", "changes", "terminal"];

const TERMINAL_NOTES = {
  waiting: "Starting Node. The first time can take a minute.",
  starting: "Starting Node. The first time can take a minute.",
  none: "Node could not start in this browser, so there is no terminal here.",
};

const START = [
  { label: "Start", value: "acceptEdits" },
  { label: "Start, and ask nothing", value: "auto" },
];
const startPlan = (mode: string, plan: string, comments?: { text: string; labels: string[] }) =>
  useCodeStore.getState().resolvePlan({ approved: true, plan, mode: mode as "acceptEdits" | "auto", ...(comments?.text && { feedback: comments.text, said: comments.labels.join(", ") }) });
const keepPlanning = () => useCodeStore.getState().resolvePlan({ approved: false });

type DialogId = "publish" | "commit" | "delete" | null;

export function CodeWorkspace({ projectId }: { projectId: string }) {
  const isolated = useIsolation();
  const shell = useCodeShell();
  const { go, startNew } = useGo();
  const keyHeaders = useUserKeyHeaders();
  const headers = React.useRef(keyHeaders);
  headers.current = keyHeaders;
  const task = useSearchParams().get("task");

  const status = useCodeStore((s) => s.status);
  const open = useCodeStore((s) => s.project);
  // Until this project is the open one, what the store holds is about another.
  const project = open?.id === projectId ? open : null;
  const sessionId = useCodeStore((s) => s.sessionId);
  const name = useCodeStore((s) => s.sessions.find((x) => x.id === s.sessionId)?.name ?? null);
  const from = useCodeStore((s) => s.sessions.find((x) => x.id === s.sessionId)?.from);
  const running = useCodeStore((s) => s.running);
  const commands = useCodeStore((s) => s.commands);
  const silent = useCodeStore((s) => s.trace.length === 0);
  const empty = !project || silent;
  const ready = !!project && status === "ready";
  // The files, the terminal and the servers belong to the project, and so do the panes they are in.
  const layoutKey = keyFor("code", projectId);

  // ── Opening ────────────────────────────────────────────────────────────────

  const wanted = React.useRef(task);
  wanted.current = task;
  React.useEffect(() => {
    if (isolated) void useCodeStore.getState().boot(projectId, wanted.current);
  }, [isolated, projectId]);

  /** A task typed on the page before this one, until its message is in the conversation. */
  const [starting, setStarting] = React.useState(() => peekStart(projectId));
  const begun = React.useRef(false);
  React.useEffect(() => {
    if (begun.current && !silent) setStarting(null);
  }, [silent]);

  const send = React.useCallback(async (text: string, files: File[] = [], handed?: Handover, about: PointedAt[] = []) => {
    const s = useCodeStore.getState();
    const moved = handed ? await s.bringIn(handed.files) : [];
    const added = files.length ? await s.addFiles(files) : [];
    const said = [text.trim(), added.map((p) => `@${p}`).join(" ")].filter(Boolean).join("\n\n");
    const context = handed && [handed.context, moved.length ? `The project already had other files of the same name, so these are in from-chat/: ${moved.join(", ")}` : ""].filter(Boolean).join("\n\n");
    if (said) await s.runTask(said, headers.current, { about, ...(handed && { context, from: handed.from }) });
  }, []);

  React.useEffect(() => {
    if (!ready) return;
    const s = useCodeStore.getState();
    const next = peekStart(projectId);
    if (next) {
      clearStart();
      s.clearConversation();
      begun.current = true;
      void send(next.text, next.files, next.handed).finally(() => setStarting(null));
      return;
    }
    if (task === "new") {
      if (s.sessionId && !s.running) s.clearConversation();
    } else if (task && task !== s.sessionId) {
      void s.openSession(task);
    }
  }, [ready, projectId, task, send]);

  // The address names the task, so it can be reloaded, bookmarked and gone back to.
  React.useEffect(() => {
    if (!sessionId || !project) return;
    const href = taskHref(projectId, sessionId);
    if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, "", href);
  }, [sessionId, project, projectId]);

  // It can be given another name on its own page.
  const called = useCodeIndex((s) => s.projects?.find((p) => p.id === projectId)?.name);
  React.useEffect(() => {
    const p = useCodeStore.getState().project;
    if (called && p?.id === projectId && p.name !== called) useCodeStore.setState({ project: { ...p, name: called } });
  }, [called, projectId, ready]);

  // Writes are batched for a moment; push them out before the page goes.
  React.useEffect(() => {
    const flush = () => void useCodeStore.getState().flushFiles();
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  // ── Panes ──────────────────────────────────────────────────────────────────

  const show = React.useCallback((pane: PaneId) => useWorkbench.getState().openPane(layoutKey, pane), [layoutKey]);

  const boxKey = `code:${projectId}:${sessionId ?? "new"}`;
  const [points, setPoints] = useUnsentList<PointedAt>(`${boxKey}:points`);
  const [asked, setAsked] = React.useState(0);
  const point = React.useCallback((what: PointedAt) => {
    // The same thing twice says no more than once.
    setPoints((all) => [...all.filter((p) => p.label !== what.label || p.text !== what.text), what]);
    // After a comment comes the next one, not the message.
    if (what.comment) return void toast("Added to your message");
    setAsked((n) => n + 1);
    // A narrow window shows one thing at a time, and now that is the message.
    useWorkbench.getState().showPane(layoutKey, "thread");
  }, [layoutKey, setPoints]);

  const pointed = React.useRef(points);
  pointed.current = points;
  const takeComments = React.useCallback(() => {
    const comments = pointed.current.filter((p) => p.comment);
    if (comments.length) setPoints((all) => all.filter((p) => !p.comment));
    return { text: pointedText(comments), labels: comments.map((c) => c.label) };
  }, [setPoints]);

  const [dialog, setDialog] = React.useState<DialogId>(null);
  const changeCount = useCodeStore((s) => Object.keys(s.changedMap).length);
  const helpers = useJobsStore((s) => jobsOf(`code:${sessionId}`)(s).filter((j) => j.state === "running").length);
  const live = useCodeStore((s) => s.shells.filter((x) => x.status === "running").length) + helpers;
  useLoadedSoon(SOON);
  const panes = React.useMemo<Pane[]>(
    () => [
      { id: "browser", title: "Browser", icon: Globe, keep: true, keys: "Ctrl+Shift+B", body: () => <BrowserPane onPoint={point} /> },
      {
        id: "changes",
        title: "Changes",
        icon: FileDiff,
        keys: "Ctrl+Shift+D",
        badge: changeCount ? <span className="tnum text-2xs text-muted-foreground">{changeCount}</span> : undefined,
        body: () => (
          <CodeChangesPane
            onPoint={point}
            onShowFile={(path) => {
              show("files");
              void useCodeStore.getState().openFile(path);
            }}
            onPublish={() => setDialog("publish")}
            onCommit={() => setDialog("commit")}
          />
        ),
      },
      { id: "terminal", title: "Terminal", icon: SquareTerminal, keep: true, keys: "Ctrl+`", body: ({ shown }) => <TerminalPane terminals={codeTerminals} atlas={atlasBus} shown={shown} onPoint={point} notes={TERMINAL_NOTES} /> },
      { id: "files", title: "Files", icon: Folder, keep: true, keys: "Ctrl+Shift+F", body: () => <FilesPane /> },
      { id: "side", title: "Side chat", icon: MessagesSquare, keep: true, keys: "Ctrl+;", body: () => <CodeSidePane onPoint={point} /> },
      { id: "plan", title: "Plan", icon: ListChecks, body: ({ alone }) => <CodePlanPane alone={alone} onPoint={point} /> },
      {
        id: "tasks",
        title: "Background",
        icon: Layers,
        badge: live ? <span className="tnum text-2xs text-muted-foreground">{live}</span> : undefined,
        body: () => <CodeBackgroundPane />,
      },
    ],
    [point, show, changeCount, live],
  );
  usePaneKeys(layoutKey, panes);

  // A plan is read where there is room for it, the first time by itself.
  const planShown = useWorkbench((s) => isShown(layoutOf(s, layoutKey), "plan") && roomBeside());
  const planned = useCodeStore((s) => !!s.pendingPlan);
  React.useEffect(() => {
    if (planned && roomBeside()) show("plan");
  }, [planned, show]);

  // A server coming up is worth seeing, once: closing the pane is an answer.
  const previewUrl = useCodeStore((s) => s.previewUrl);
  const hadPreview = React.useRef(previewUrl);
  React.useEffect(() => {
    if (previewUrl && !hadPreview.current) show("browser");
    hadPreview.current = previewUrl;
  }, [previewUrl, show]);

  // So is Atlas trying what it made, the first time in a task.
  const trying = useAtWork((s) => !!s[`code:${projectId}`]);
  const watched = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!trying || !sessionId || watched.current === sessionId || !mayComeUp(layoutKey)) return;
    watched.current = sessionId;
    show("browser");
  }, [trying, sessionId, show, layoutKey]);

  // So is the page a task has made. It needs no server, so nothing else says it is there.
  const shownFor = React.useRef<string | null>(null);
  const wasRunning = React.useRef(running);
  React.useEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    // It may have used up part of the free allowance.
    if (ended) refreshQuota();
    const s = useCodeStore.getState();
    if (!ended || !s.sessionId || shownFor.current === s.sessionId || s.previewUrl || !mayComeUp(layoutKey)) return;
    if (!Object.keys(s.changedMap).some((p) => /\.(html?|css|m?js|jsx|tsx?|svg)$/i.test(p))) return;
    const id = s.sessionId;
    void s.readProject().then((files) => {
      if (howItRuns(files).kind !== "page" || useCodeStore.getState().sessionId !== id || !mayComeUp(layoutKey)) return;
      shownFor.current = id;
      show("browser");
    });
  }, [running, show, layoutKey]);

  const actions = React.useMemo<ThreadActions>(
    () => ({
      openFile: (path, line) => {
        show("files");
        void useCodeStore.getState().openFile(path, line);
      },
      openChanges: () => show("changes"),
      takeComments,
    }),
    [show, takeComments],
  );

  // ── Message box ────────────────────────────────────────────────────────────

  const [text, setText] = useDraft(boxKey);
  const [files, setFiles] = useUnsentList<File>(`${boxKey}:files`);
  const [naming, setNaming] = React.useState<"task" | "project" | null>(null);
  const paths = useCodeStore((s) => s.paths);
  const approval = useCodeStore((s) => s.pendingApproval);
  const plan = useCodeStore((s) => s.pendingPlan);
  const question = useCodeStore((s) => s.pendingQuestion);

  // Going back to before a message puts it here to be changed.
  const draft = useCodeStore((s) => s.composerDraft);
  React.useEffect(() => {
    if (draft === null) return;
    const back = useCodeStore.getState().takeComposerDraft();
    if (back) setText(back);
  }, [draft, setText]);

  const submit = () => {
    const s = useCodeStore.getState();
    const about = points;
    const said = text.trim() || (about.some((p) => p.comment) ? ONLY_COMMENTS : "");
    if (!said && !files.length) return;
    setText("");
    setPoints([]);
    const whole = [said, pointedText(about)].filter(Boolean).join("\n\n");
    if (question) return s.answerQuestion(whole);
    if (plan) return s.resolvePlan({ approved: false, feedback: whole, said: [text.trim() && `“${text.trim()}”`, ...about.map((p) => p.label)].filter(Boolean).join(", ") });
    if (approval) {
      // "No, do this instead."
      s.queueSteering(said, about);
      return s.resolveApproval(false);
    }
    if (s.running) return s.queueSteering(said, about);
    const sent = files;
    setFiles([]);
    void send(said, sent, undefined, about);
  };

  const placeholder = question
    ? "Type your answer"
    : plan
      ? "Say what to change in the plan"
      : approval
        ? "Or say what to do instead"
        : running
          ? "Add something while it works"
          : empty
            ? "Describe a task, or ask about the project"
            : "Reply";

  const above = (
    <>
      <TaskList />
      {approval ? (
        <Approval key={approval.id} />
      ) : plan ? (
        <PlanCard
          plan={plan.plan}
          choices={START}
          onApprove={(mode, text) => startPlan(mode, text, takeComments())}
          onKeepPlanning={keepPlanning}
          onOpen={() => show("plan")}
          shown={planShown}
        />
      ) : question ? (
        <QuestionCard
          question={question.question}
          options={question.options}
          onAnswer={(a) => useCodeStore.getState().answerQuestion(a)}
          onSkip={() => useCodeStore.getState().answerQuestion("")}
        />
      ) : null}
    </>
  );

  // ── Screen ─────────────────────────────────────────────────────────────────

  const opening = !ready && status !== "missing" && status !== "disconnected" && status !== "error";
  const turns = starting ? (
    <Starting text={starting.text} />
  ) : empty ? null : (
    <CodeThread onSend={(t) => void send(t)} />
  );

  const thread =
    status === "missing" ? (
      <Notice title="This project is not in this browser">
        <p>Projects are kept in the browser they were made in. It may be in another one, or it was deleted.</p>
        <Button onClick={() => shell.newTask()}>Start something new</Button>
      </Notice>
    ) : status === "error" ? (
      <Notice title="The workspace could not start">
        <p>{useCodeStore.getState().bootNote}</p>
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </Notice>
    ) : (
      <Thread
        turns={turns}
        resetKey={sessionId ?? projectId}
        running={running}
        greeting={
          <h1 className="font-display text-headline text-foreground">
            {opening ? "Opening the project" : `What should we do in ${project?.name ?? "this project"}?`}
          </h1>
        }
        suggestions={
          ready && (
            <div className="flex flex-wrap justify-center gap-2">
              {["Explain how this project works", "Find a bug and fix it", "Add tests for what is not covered"].map((s) => (
                <Suggestion key={s} onClick={() => void send(s)}>
                  {s}
                </Suggestion>
              ))}
            </div>
          )
        }
        onFiles={ready && !running ? (list) => setFiles((f) => [...f, ...Array.from(list)]) : undefined}
        above={above}
        composer={
          status === "disconnected" ? (
            <Reconnect projectId={projectId} />
          ) : (
            <CodeComposer
              value={text}
              onChange={setText}
              onSend={submit}
              onFiles={(list) => setFiles((f) => [...f, ...list])}
              files={files}
              onRemoveFile={(i) => setFiles((f) => f.filter((_, n) => n !== i))}
              points={points}
              onRemovePoint={(id) => setPoints((all) => all.filter((p) => p.id !== id))}
              running={running}
              onStop={() => useCodeStore.getState().stop()}
              disabled={!ready}
              placeholder={placeholder}
              paths={paths}
              onSettings={() => usePanels.getState().openSettings("code")}
              focusKey={`${sessionId}:${ready}:${asked}`}
              onComputer={!!project?.local}
            />
          )
        }
        footnote={
          ready &&
          commands === "off" &&
          !project.local && (
            <p className="pb-3 text-center text-xs text-muted-foreground">
              Node could not start here, so commands cannot run. Files and Python still work.{" "}
              <button type="button" onClick={() => window.location.reload()} className="underline underline-offset-2 hover:text-foreground">
                Try again
              </button>
            </p>
          )
        }
      />
    );

  const store = useCodeStore.getState();
  const close = (o: boolean) => !o && setDialog(null);
  return (
    <>
      <Header
        title={starting ? "New task" : project && !empty ? (name ?? "New task") : null}
        field={
          naming && (
            <RenameField
              key={naming}
              label={naming === "task" ? "Task name" : "Project name"}
              value={(naming === "task" ? name : project?.name) ?? ""}
              className="max-w-xs"
              onDone={(v) => {
                setNaming(null);
                if (!v) return;
                if (naming === "task") {
                  if (sessionId) void store.renameSession(sessionId, v);
                } else void renameProject(projectId, v);
              }}
            />
          )
        }
        menu={
          sessionId && !starting ? (
            <>
              <DropdownMenuItem onSelect={() => setNaming("task")}>
                <Pencil /> Rename
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={running}
                onSelect={() => {
                  const s = useCodeStore.getState();
                  startNew("chat", undefined, discuss(projectId, name ?? "Coding task", s.trace, s.reviewFiles()));
                }}
              >
                <MessageSquare /> Discuss in Chat
              </DropdownMenuItem>
              {from && (
                <DropdownMenuItem onSelect={() => go(conversationPath(from.chat))}>
                  <CornerUpLeft /> Back to the chat it came from
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => usePanels.getState().openSettings("code")}>
                <Settings2 /> Permissions, checks and more
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-danger focus:text-danger" onSelect={() => setDialog("delete")}>
                <Trash2 className="!text-danger" /> Delete
              </DropdownMenuItem>
            </>
          ) : undefined
        }
        hint={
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
                <DropdownMenuItem onSelect={() => show("files")}>
                  <Folder /> Show files
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setNaming("project")}>
                  <Pencil /> Rename project
                </DropdownMenuItem>
                {!project.local && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void store
                        .flushFiles()
                        .then(() => downloadProject(projectId, project.name))
                        .catch((e) => toast((e as Error).message, { tone: "error" }))
                    }
                  >
                    <Download /> Download .zip
                  </DropdownMenuItem>
                )}
                {project.github && (
                  <DropdownMenuItem onSelect={() => setDialog("publish")}>
                    <GitBranch /> Publish to GitHub
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => go(projectPageHref(projectId))}>
                  <FolderGit2 /> Instructions, files and more
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        {project && <PaneButtons layoutKey={layoutKey} panes={panes} primary={ON_BAR} />}
      </Header>
      <ThreadActionsProvider value={actions}>
        <Workbench layoutKey={layoutKey} thread={thread} threadTitle="Task" threadIcon={MessagesSquare} panes={panes} />
      </ThreadActionsProvider>
      <PublishDialog open={dialog === "publish"} onOpenChange={close} />
      <CommitDialog open={dialog === "commit"} onOpenChange={close} suggested={name ?? ""} />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={close}
        title="Delete this task?"
        description={<>“{name}” and everything said in it will be removed. The project&rsquo;s files stay. This cannot be undone.</>}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          setDialog(null);
          if (sessionId) void store.deleteSession(sessionId);
          shell.newTask(projectId);
        }}
      />
    </>
  );
}

function CodeBackgroundPane() {
  const shells = useCodeStore((s) => s.shells);
  const task = useCodeStore((s) => s.sessionId);
  const helpers = useJobsStore(jobsOf(`code:${task}`));
  const jobs = React.useMemo<Job[]>(
    () => [
      ...helpers,
      ...shells.map((s): Job => ({
        id: s.id,
        kind: s.ports?.length ? "server" : "command",
        title: s.command,
        state: s.status === "running" ? "running" : s.status === "killed" ? "stopped" : s.exitCode ? "failed" : "done",
        note: s.status === "running" ? (s.ports?.length ? `Serving on port ${s.ports.join(" and ")}` : undefined) : s.exitCode ? `Failed with code ${s.exitCode}` : undefined,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
      })),
    ],
    [helpers, shells],
  );
  const store = useCodeStore.getState();
  return <BackgroundPane jobs={jobs} onStop={(id) => (id.startsWith("job-") ? stopJob(id) : store.killShell(id))} outputOf={(id) => store.shellOutput(id)} />;
}

function CodeSidePane({ onPoint }: { onPoint: (what: PointedAt) => void }) {
  const task = useCodeStore((s) => s.sessionId);
  const modelId = useCodeStore((s) => s.modelId);
  const headers = useUserKeyHeaders();
  return <SidePane chat={task && `code:${task}`} work={() => sideOfTask(modelId, headers)} onPoint={onPoint} />;
}

function useItems() {
  const todos = useCodeStore((s) => s.todos);
  return React.useMemo(
    () =>
      todos.map((t) => ({
        text: t.status === "in_progress" && t.activeForm ? t.activeForm : t.content,
        state: t.status === "completed" ? ("done" as const) : t.status === "in_progress" ? ("doing" as const) : ("todo" as const),
      })),
    [todos],
  );
}

function CodePlanPane({ alone, onPoint }: { alone: boolean; onPoint: (what: PointedAt) => void }) {
  const waiting = useCodeStore((s) => s.pendingPlan?.plan);
  const { takeComments } = useThreadActions();
  const approved = useCodeStore((s) => s.trace.findLast((e) => e.kind === "plan" && e.status === "approved"));
  const items = useItems();
  return <PlanPane plan={waiting ?? (approved?.kind === "plan" ? approved.plan : null)} waiting={!!waiting} alone={alone} items={items} choices={START} onApprove={(mode, text) => startPlan(mode, text, takeComments?.())} onKeepPlanning={keepPlanning} onPoint={onPoint} />;
}

function TaskList() {
  return <Checklist items={useItems()} />;
}

function Approval() {
  const call = useCodeStore((s) => s.pendingApproval);
  const more = useCodeStore((s) => s.moreApprovals);
  const local = useCodeStore((s) => !!s.project?.local);
  if (!call) return null;
  return <ApprovalCard {...describeApproval(call, local)} more={more} onAnswer={(allow, always) => useCodeStore.getState().resolveApproval(allow, always)} />;
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-sm text-muted-foreground">
      <h1 className="font-display text-title text-foreground">{title}</h1>
      <div className="max-w-md space-y-4">{children}</div>
    </div>
  );
}

function Reconnect({ projectId }: { projectId: string }) {
  const note = useCodeStore((s) => s.bootNote);
  const root = useCodeStore((s) => s.project?.local?.root);
  return (
    <div className="space-y-4 rounded-2xl border border-border bg-surface p-4 text-left">
      <div>
        <p className="text-sm font-medium">Connect to {root ?? "the folder"} to carry on</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{note}</p>
      </div>
      <ConnectComputer
        folder={root}
        onCreds={async (creds) => {
          await connectFolder(creds);
          await useCodeStore.getState().boot(projectId);
        }}
      />
    </div>
  );
}
