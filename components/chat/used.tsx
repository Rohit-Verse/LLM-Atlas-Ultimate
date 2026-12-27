"use client";

/** What a reply went by, beside the conversation: what Atlas remembers, the project and its files. One quiet line that opens. */

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Collapsible } from "@/components/ui/collapsible";
import type { Used } from "@/lib/chat/types";
import { usePanels } from "@/lib/store/panels-store";
import { cn } from "@/lib/utils";

const joined = (list: string[]): string => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

/** "Used 2 memories, the instructions of Bakery and menu.md" */
export function usedLine(u: Used): string {
  const notes = u.project?.notes.length ?? 0;
  const memories = (u.memories?.length ?? 0) + notes;
  return `Used ${joined([
    ...(memories ? [memories === 1 ? "1 memory" : `${memories} memories`] : []),
    ...(u.project?.instructions ? [`the instructions of ${u.project.name}`] : []),
    ...(u.files?.length ? [u.files.length === 1 ? u.files[0] : `${u.files.length} files`] : []),
    ...(u.skills?.length ? [`what it knows about ${joined(u.skills)}`] : []),
  ])}`;
}

function Group({ name, items, action }: { name: string; items: string[]; action?: React.ReactNode }) {
  if (!items.length) return null;
  return (
    <div className="py-1.5">
      <p className="flex items-center gap-2 text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {action}
      </p>
      <ul>
        {items.map((t) => (
          <li key={t} className="py-0.5">
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}

const ACT = "shrink-0 rounded-md underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

export function UsedLine({ used: u }: { used: Used }) {
  const [open, setOpen] = React.useState(false);
  const { project } = u;
  const inProject = project && (
    <AppLink href={`/projects/${project.id}`} className={ACT}>
      Open the project
    </AppLink>
  );
  return (
    <div className="my-1 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="group/line flex min-h-9 max-w-full items-center gap-1.5 rounded-md text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 sm:min-h-7"
      >
        <span className="min-w-0 truncate">{usedLine(u)}</span>
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 opacity-60 transition group-hover/line:opacity-100", open && "rotate-90 opacity-100")} />
      </button>
      <Collapsible open={open}>
        <div className="border-l border-border py-0.5 pl-3.5">
          <Group
            name="Remembered about you"
            items={u.memories ?? []}
            action={
              <button type="button" className={ACT} onClick={() => usePanels.getState().openSettings("memory")}>
                Change
              </button>
            }
          />
          {project && <Group name={`Remembered in ${project.name}`} items={project.notes} action={inProject} />}
          {project?.instructions && !project.notes.length && <Group name="Project" items={[`The instructions of ${project.name}`]} action={inProject} />}
          <Group name="Files" items={u.files ?? []} />
          <Group name="Knows how to make" items={u.skills ?? []} />
        </div>
      </Collapsible>
    </div>
  );
}
