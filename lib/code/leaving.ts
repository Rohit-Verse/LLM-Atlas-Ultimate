"use client";

import { create } from "zustand";
import { getActivity } from "@/lib/workbench/activity";

/**
 * The browser runs one workspace at a time, so opening another task ends the
 * one that is at work. That is asked first, whichever way the person goes: from
 * the list, the search, or a new task.
 */
export const useLeaving = create<{ go: (() => void) | null }>(() => ({ go: null }));

/**
 * Do it, or ask first when it would end something. `to` is what is being opened.
 *
 * What is at work is read from what the menu shows. Asking the code store would
 * put the whole code engine into every page with a menu.
 */
export function leaveFor(go: () => void, to?: { projectId: string; taskId?: string }): void {
  const at = getActivity().find((a) => a.id.startsWith("code:"));
  const [, project, task] = at?.id.split(":") ?? [];
  const same = !!to && project === to.projectId && (!to.taskId || task === to.taskId);
  if (at && !same) useLeaving.setState({ go });
  else go();
}
