"use client";

/**
 * What every page of Code shares: the way from one task to another. The list of
 * them is in the menu, `components/code/recents.tsx`.
 */

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "@/components/ui/toast";
import { leaveFor } from "@/lib/code/leaving";
import { followCode } from "@/lib/code/activity";
import { projectHref, taskHref } from "@/lib/code/links";
import { fileOf } from "@/lib/chat/carry";
import { followHandoffs } from "@/lib/handoff/report";
import type { Handover } from "@/lib/handoff/to-code";
import { codeFor } from "@/lib/projects/actions";
import { getWorkspace } from "@/lib/code/workspace";
import { useCodeStore } from "@/lib/store/code-store";
import { useSurfaceApi } from "@/lib/workbench/surfaces";

/** What a new task starts with, handed from the page it was typed on to the workspace that runs it. */
export interface Start {
  projectId: string;
  text: string;
  files: File[];
  /** The chat that goes on here. */
  handed?: Handover;
}
let start: Start | null = null;
/** What is waiting to start in this project. It stays until `clearStart`. */
export const peekStart = (projectId: string): Start | null => (start?.projectId === projectId ? start : null);
export const clearStart = () => void (start = null);

/** What another page gives a new task to begin with. It is put in the box, to be read before it is sent. */
export interface Brought {
  text: string;
  files: File[];
}

interface CodeShellApi {
  openTask: (projectId: string, taskId: string) => void;
  /**
   * `make` runs once it is clear the task may start, so nothing is created for
   * one that does not. `passing`: this page was only come through, so Back does
   * not stop at it.
   */
  startTask: (make: () => Promise<Start>, passing?: boolean) => void;
  /** What a task handed over from another page asks, while its project is opening. */
  opening: string | null;
  /** The empty message box, on this project when one is given. */
  newTask: (projectId?: string) => void;
  brought: Brought | null;
  /** It is in the box now. */
  taken: () => void;
}

const Context = React.createContext<CodeShellApi | null>(null);
export function useCodeShell(): CodeShellApi {
  const api = React.useContext(Context);
  if (!api) throw new Error("useCodeShell outside CodeShell");
  return api;
}

export function CodeShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [brought, setBrought] = React.useState<Brought | null>(null);
  const [opening, setOpening] = React.useState<string | null>(null);
  const here = usePathname();
  React.useEffect(() => {
    if (here !== "/code") setOpening(null);
  }, [here]);

  const api = React.useMemo<CodeShellApi>(
    () => ({
      openTask: (projectId, taskId) => leaveFor(() => router.push(taskHref(projectId, taskId)), { projectId, taskId }),
      startTask(make, passing) {
        // It would make a project and then have no page to open it on.
        if (!navigator.onLine) return void toast("You are offline. A task can start once you are back.");
        leaveFor(() => {
          make().then(
            (next) => {
              start = next;
              const href = `${projectHref(next.projectId)}?task=new`;
              if (passing && window.location.pathname === "/code") router.replace(href);
              else router.push(href);
            },
            (e) => {
              setOpening(null);
              toast((e as Error).message, { tone: "error", durationMs: 6_000 });
            },
          );
        });
      },
      newTask(projectId) {
        router.push(projectId ? `/code?project=${encodeURIComponent(projectId)}` : "/code");
      },
      opening,
      brought,
      taken: () => setBrought(null),
    }),
    [router, brought, opening],
  );

  useSurfaceApi("code", {
    startNew: (text, carry) => {
      const said = text ?? carry?.draft;
      const { handOver } = carry ?? {};
      if (handOver) {
        return api.startTask(async () => {
          setOpening(said ?? "");
          const handed = await handOver();
          return { projectId: handed.projectId, text: said ?? "", files: [], handed };
        }, true);
      }
      const files = carry?.files?.flatMap(fileOf) ?? [];
      const into = carry?.project;
      if (into && carry.begin) {
        return api.startTask(async () => {
          setOpening(said ?? "");
          await codeFor(into);
          return { projectId: into, text: said ?? "", files };
        }, true);
      }
      if (!said && !files.length) return api.newTask(useCodeStore.getState().project?.id);
      setBrought({ text: said ?? "", files });
      // It comes from somewhere else, so it has nothing to do with the project that is open.
      api.newTask(into);
    },
    open: () => {},
  });

  React.useEffect(() => {
    followCode();
    followHandoffs();
  }, []);

  // Node is on its way before the first task needs it.
  React.useEffect(() => {
    if (window.crossOriginIsolated) getWorkspace();
  }, []);

  return <Context.Provider value={api}>{children}</Context.Provider>;
}
