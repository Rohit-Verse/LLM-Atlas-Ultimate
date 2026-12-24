"use client";

/**
 * What every page of Code shares: the way from one task to another. The list of
 * them is in the menu, `components/code/recents.tsx`.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { leaveFor } from "@/lib/code/leaving";
import { followCode } from "@/lib/code/activity";
import { projectHref, taskHref } from "@/lib/code/links";
import { getWorkspace } from "@/lib/code/workspace";
import { useCodeStore } from "@/lib/store/code-store";
import { useSurfaceApi } from "@/lib/workbench/surfaces";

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

  const api = React.useMemo<CodeShellApi>(
    () => ({
      openTask: (projectId, taskId) => leaveFor(() => router.push(taskHref(projectId, taskId)), { projectId, taskId }),
      openProject: (projectId) => leaveFor(() => router.push(projectHref(projectId)), { projectId }),
      async closeProject(projectId) {
        if (useCodeStore.getState().project?.id === projectId) await useCodeStore.getState().close();
      },
      startTask(make) {
        leaveFor(() => {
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
    [router],
  );

  useSurfaceApi("code", {
    startNew: () => api.newTask(useCodeStore.getState().project?.id),
    open: () => {},
    projects: api.goProjects,
  });

  React.useEffect(followCode, []);

  // Node is on its way before the first task needs it.
  React.useEffect(() => {
    if (window.crossOriginIsolated) getWorkspace();
  }, []);

  return <Context.Provider value={api}>{children}</Context.Provider>;
}
