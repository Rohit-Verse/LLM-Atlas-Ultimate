"use client";

/** Every project in this browser: open, rename, take a copy, delete. */

import * as React from "react";
import { ChevronDown, Download, Folder, Github, HardDrive, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Busy, useAddProject } from "@/components/code/add-project";
import { useCodeShell } from "@/components/code/shell";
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
import { Header } from "@/components/workbench/header";
import { RenameField } from "@/components/workbench/recents";
import { projectHref } from "@/lib/code/links";
import { downloadProject } from "@/lib/code/project/actions";
import { deleteProject, updateProject, type ProjectMeta } from "@/lib/code/project/repo";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { keyFor, useWorkbench } from "@/lib/workbench/store";
import { timeAgo } from "@/lib/utils";

/** Where it came from and what is in it, in a few words. */
function about(p: ProjectMeta): string {
  if (p.local) return p.local.root;
  const files = `${p.fileCount} file${p.fileCount === 1 ? "" : "s"}`;
  const tasks = p.tasks?.length ? `, ${p.tasks.length} task${p.tasks.length === 1 ? "" : "s"}` : "";
  return `${p.github ? `${p.github.owner}/${p.github.repo}, ` : ""}${files}${tasks}`;
}

export function CodeProjects() {
  const shell = useCodeShell();
  const projects = useCodeIndex((s) => s.projects);
  const error = useCodeIndex((s) => s.error);
  const load = useCodeIndex((s) => s.load);
  React.useEffect(() => void load(), [load]);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [doomed, setDoomed] = React.useState<ProjectMeta | null>(null);
  const add = useAddProject((id) => shell.newTask(id));

  return (
    <>
      <Header title="Projects">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="primary" disabled={!!add.busy}>
              {add.busy ? (
                <Busy>{add.busy}</Busy>
              ) : (
                <>
                  Add a project <ChevronDown />
                </>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            {add.items}
          </DropdownMenuContent>
        </DropdownMenu>
      </Header>
      {add.ui}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-4 pb-16 pt-4 sm:px-6">
          {error && (
            <p role="alert" className="mb-4 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
              The projects could not be read: {error}
            </p>
          )}
          {projects?.length === 0 && !error && (
            <div className="pt-16 text-center">
              <h1 className="font-display text-2xl">No projects yet</h1>
              <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
                Describe something to build and a project is made for it, or add one you already have.
              </p>
              <Button variant="primary" className="mt-5" onClick={() => shell.newTask()}>
                Start a task
              </Button>
            </div>
          )}
          {!!projects?.length && (
            <>
              <p className="mb-3 text-sm text-muted-foreground">
                Kept in this browser, with their tasks. Download one to have a copy elsewhere.
              </p>
              <ul className="divide-y divide-border">
                {projects.map((p) => {
                  const Icon = p.local ? HardDrive : p.github ? Github : Folder;
                  return (
                    <li key={p.id} className="group/project flex items-center gap-3 py-3">
                      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <div className="min-w-0 flex-1">
                        {renaming === p.id ? (
                          <RenameField
                            label="Project name"
                            value={p.name}
                            className="max-w-sm"
                            onDone={async (name) => {
                              setRenaming(null);
                              if (!name || name === p.name) return;
                              await updateProject(p.id, { name });
                              await load();
                            }}
                          />
                        ) : (
                          <a
                            href={projectHref(p.id)}
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                              e.preventDefault();
                              shell.openProject(p.id);
                            }}
                            className="block truncate text-sm font-medium hover:underline"
                          >
                            {p.name}
                          </a>
                        )}
                        <p className="truncate text-xs text-muted-foreground">{about(p)}</p>
                      </div>
                      <span className="hidden shrink-0 text-xs text-faint sm:block">{timeAgo(p.openedAt)}</span>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`More for ${p.name}`}
                            className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2"
                          >
                            <MoreHorizontal className="size-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onSelect={() => setRenaming(p.id)}>
                            <Pencil /> Rename
                          </DropdownMenuItem>
                          {!p.local && (
                            <DropdownMenuItem
                              onSelect={() => void downloadProject(p.id, p.name).catch((e) => toast((e as Error).message, { tone: "error" }))}
                            >
                              <Download /> Download .zip
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-danger focus:text-danger" onSelect={() => setDoomed(p)}>
                            <Trash2 className="!text-danger" /> {p.local ? "Remove" : "Delete"}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={!!doomed}
        onOpenChange={(o) => !o && setDoomed(null)}
        title={doomed?.local ? `Remove “${doomed.name}” from Atlas?` : `Delete “${doomed?.name ?? ""}”?`}
        description={
          doomed?.local
            ? "Its tasks are removed from this browser. The folder on your computer is not touched."
            : "Its files and tasks are removed from this browser. This cannot be undone, so download it first if you want a copy."
        }
        confirmLabel={doomed?.local ? "Remove" : "Delete"}
        destructive
        onConfirm={async () => {
          const p = doomed;
          setDoomed(null);
          if (!p) return;
          await shell.closeProject(p.id);
          await deleteProject(p.id);
          useWorkbench.getState().forget(keyFor("code", p.id));
          await load();
          toast(p.local ? `Removed ${p.name}` : `Deleted ${p.name}`);
        }}
      />
    </>
  );
}
