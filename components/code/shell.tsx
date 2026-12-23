"use client";

/**
 * What every page of Code shares: the list of tasks on the left, and the way
 * from one task to another.
 *
 * The browser runs one workspace at a time, so leaving a task that is still
 * working for another project stops it. That is asked first, here, whichever
 * way the person goes.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { FolderGit2, Search, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Toaster, toast } from "@/components/ui/toast";
import { Frame } from "@/components/workbench/frame";
import { Recents, type Recent } from "@/components/workbench/recents";
import { NavRow, SideNav } from "@/components/workbench/side-nav";
import { projectHref } from "@/lib/code/project/actions";
import { codeSessions } from "@/lib/code/sessions";
import { getWorkspace } from "@/lib/code/workspace";
import { allTasks, useCodeIndex } from "@/lib/store/code-index-store";
import { useCodeStore } from "@/lib/store/code-store";
import { useAtlasEvent } from "@/lib/atlas-events";

export const taskHref = (projectId: string, taskId: string) => `${projectHref(projectId)}?task=${encodeURIComponent(taskId)}`;

/** What a new task starts with, handed from the page it was typed on to the workspace that runs it. */
export interface Start {
  projectId: string;
  text: string;
  files: File[];
}
let start: Start | null = null;
/** What is waiting to start in this project. It stays until `clearStart`. */
export const peekStart = (projectId: string): Start | null => (start?.projectId === projectId ? start : null);
export const clearStart = () => void (start = null);

interface CodeShellApi {
  openTask: (projectId: string, taskId: string) => void;
  /** On the task that was open in it last. */
  openProject: (projectId: string) => void;
  /** Let go of a project that is about to be deleted. */
  closeProject: (projectId: string) => Promise<void>;
  /** `make` runs once it is clear the task may start, so nothing is created for one that does not. */
  startTask: (make: () => Promise<Start>) => void;
  /** The empty message box, on this project when one is given. */
  newTask: (projectId?: string) => void;
  goProjects: () => void;
}

const Context = React.createContext<CodeShellApi | null>(null);
export function useCodeShell(): CodeShellApi {
  const api = React.useContext(Context);
  if (!api) throw new Error("useCodeShell outside CodeShell");
  return api;
}

export function CodeShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [leaving, setLeaving] = React.useState<(() => void) | null>(null);

  /** Do it, or ask first when something is still running. */
  const guard = React.useCallback((go: () => void) => {
    if (useCodeStore.getState().running) setLeaving(() => go);
    else go();
  }, []);

  const api = React.useMemo<CodeShellApi>(
    () => ({
      openTask(projectId, taskId) {
        const s = useCodeStore.getState();
        const go = () => router.push(taskHref(projectId, taskId));
        if (s.running && s.project?.id === projectId && s.sessionId === taskId) go();
        else guard(go);
      },
      openProject(projectId) {
        const s = useCodeStore.getState();
        const go = () => router.push(projectHref(projectId));
        if (s.running && s.project?.id === projectId) go();
        else guard(go);
      },
      async closeProject(projectId) {
        if (useCodeStore.getState().project?.id === projectId) await useCodeStore.getState().close();
      },
      startTask(make) {
        guard(() => {
          make().then(
            (next) => {
              start = next;
              router.push(`${projectHref(next.projectId)}?task=new`);
            },
            (e) => toast((e as Error).message, { tone: "error", durationMs: 6_000 }),
          );
        });
      },
      newTask(projectId) {
        router.push(projectId ? `/code?project=${encodeURIComponent(projectId)}` : "/code");
      },
      goProjects: () => router.push("/code/projects"),
    }),
    [router, guard],
  );

  useAtlasEvent("new", () => api.newTask(useCodeStore.getState().project?.id));

  // Node is on its way before the first task needs it.
  React.useEffect(() => {
    if (window.crossOriginIsolated) getWorkspace();
  }, []);

  return (
    <Context.Provider value={api}>
      <Frame nav={<CodeNav api={api} />}>{children}</Frame>
      <Toaster />
      <ConfirmDialog
        open={!!leaving}
        onOpenChange={(o) => !o && setLeaving(null)}
        title="Stop the task that is running?"
        description="Atlas works on one task at a time in this browser. What it has done so far is kept, and you can carry on with it later."
        confirmLabel="Stop and continue"
        onConfirm={() => {
          const go = leaving;
          setLeaving(null);
          void useCodeStore.getState().halt().then(() => go?.());
        }}
      />
    </Context.Provider>
  );
}

function CodeNav({ api }: { api: CodeShellApi }) {
  const projects = useCodeIndex((s) => s.projects);
  const load = useCodeIndex((s) => s.load);
  React.useEffect(() => void load(), [load]);

  const openId = useCodeStore((s) => (s.project ? s.sessionId : null));
  const running = useCodeStore((s) => s.running);
  const [query, setQuery] = React.useState<string | null>(null);

  const tasks = React.useMemo(() => allTasks(projects ?? []), [projects]);
  const q = query?.trim().toLowerCase() ?? "";
  const items = React.useMemo<Recent[]>(
    () =>
      tasks
        .filter((t) => !q || t.name.toLowerCase().includes(q) || t.project.name.toLowerCase().includes(q))
        .map((t) => ({
          id: t.id,
          title: t.name,
          href: taskHref(t.projectId, t.id),
          updatedAt: t.updatedAt,
          note: t.project.name,
          busy: running && t.id === openId,
        })),
    [tasks, q, running, openId],
  );

  return (
    <SideNav
      surface="code"
      newLabel="New task"
      newHref="/code"
      onNew={() => api.newTask(useCodeStore.getState().project?.id)}
      links={
        <>
          <NavRow icon={Search} onClick={() => setQuery((v) => (v === null ? "" : null))} on={query !== null}>
            Search
          </NavRow>
          <NavRow icon={FolderGit2} onClick={api.goProjects}>
            Projects
          </NavRow>
        </>
      }
    >
      {query !== null && <SearchField value={query} onChange={setQuery} onClose={() => setQuery(null)} label="Search tasks" />}
      {projects && (
        <Recents
          items={items}
          activeId={openId}
          noun="task"
          deleteNote="and everything said in it will be removed. The project's files stay."
          empty={q ? "No task matches that." : "Your tasks will be listed here."}
          onOpen={(id) => {
            const t = tasks.find((x) => x.id === id);
            if (t) api.openTask(t.projectId, id);
          }}
          onRename={(id, name) => {
            const s = useCodeStore.getState();
            void (s.sessions.some((x) => x.id === id) ? s.renameSession(id, name) : codeSessions.rename(id, name));
          }}
          onDelete={(id) => {
            const s = useCodeStore.getState();
            if (id === s.sessionId) api.newTask(s.project?.id);
            void (s.sessions.some((x) => x.id === id) ? s.deleteSession(id) : codeSessions.remove(id));
          }}
        />
      )}
    </SideNav>
  );
}

export function SearchField({
  value,
  onChange,
  onClose,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  onClose: () => void;
  label: string;
}) {
  return (
    <div className="sticky top-0 z-10 -mx-2 bg-surface/95 px-2 pb-1.5 pt-1">
      <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-background pl-2.5 pr-1 focus-within:border-border-strong">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          value={value}
          aria-label={label}
          placeholder={label}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onClose();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
        />
        <button type="button" aria-label="Close search" onClick={onClose} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
