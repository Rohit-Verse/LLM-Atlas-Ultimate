"use client";

/** The coding tasks there were, in the menu. Loaded after the page, which may be about something else. */

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Recents, type Recent } from "@/components/workbench/recents";
import { useActivity } from "@/components/workbench/use-activity";
import { useGo } from "@/components/workbench/use-go";
import { leaveFor } from "@/lib/code/leaving";
import { taskHref } from "@/lib/code/links";
import { allTasks, useCodeIndex } from "@/lib/store/code-index-store";

/** The whole code engine: fetched when a task is changed, not with every page. */
async function change(id: string, name?: string) {
  const [{ useCodeStore }, { codeSessions }] = await Promise.all([import("@/lib/store/code-store"), import("@/lib/code/sessions")]);
  const s = useCodeStore.getState();
  const open = s.sessions.some((x) => x.id === id);
  if (name !== undefined) await (open ? s.renameSession(id, name) : codeSessions.rename(id, name));
  else await (open ? s.deleteSession(id) : codeSessions.remove(id));
}

export function CodeRecents() {
  const { go, startNew } = useGo();
  const pathname = usePathname();
  const params = useSearchParams();
  const projects = useCodeIndex((s) => s.projects);
  const load = useCodeIndex((s) => s.load);
  React.useEffect(() => void load(), [load]);

  const open = pathname.startsWith("/code/") ? params.get("task") : null;
  const running = useActivity().find((x) => x.id.startsWith("code:"))?.id.split(":")[2];

  const tasks = React.useMemo(() => allTasks(projects ?? []), [projects]);
  const items = React.useMemo<Recent[]>(
    () =>
      tasks.map((t) => ({
        id: t.id,
        title: t.name,
        href: taskHref(t.projectId, t.id),
        updatedAt: t.updatedAt,
        note: t.project.name,
        busy: t.id === running,
      })),
    [tasks, running],
  );

  if (!projects) return null;
  return (
    <Recents
      items={items}
      activeId={open}
      noun="task"
      deleteNote="and everything said in it will be removed. The project's files stay."
      empty="Your tasks will be listed here."
      onOpen={(id) => {
        const t = tasks.find((x) => x.id === id);
        if (t) leaveFor(() => go(taskHref(t.projectId, id)), { projectId: t.projectId, taskId: id });
      }}
      onRename={(id, name) => void change(id, name)}
      onDelete={(id) => {
        if (id === open) startNew("code");
        void change(id);
      }}
    />
  );
}
