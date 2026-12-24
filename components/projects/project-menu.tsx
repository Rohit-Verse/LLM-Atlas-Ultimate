"use client";

/** What can be done with a project as a whole, in the list and on its own page. */

import * as React from "react";
import { Download, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { downloadProject } from "@/lib/code/project/actions";
import { deleteWholeProject } from "@/lib/projects/actions";
import type { WholeProject } from "@/lib/projects/join";
import { cn } from "@/lib/utils";

export function ProjectMenu({ project, onRename, onDeleted, className }: { project: WholeProject; onRename: () => void; onDeleted?: () => void; className?: string }) {
  const [asking, setAsking] = React.useState(false);
  const local = !!project.code?.local;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`More for ${project.name}`}
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground data-[state=open]:bg-surface-2",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              className,
            )}
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {/* After the menu has closed: it hands the focus back as it goes, and that would end the naming. */}
          <DropdownMenuItem onSelect={() => setTimeout(onRename, 0)}>
            <Pencil /> Rename
          </DropdownMenuItem>
          {project.code && !local && (
            <DropdownMenuItem onSelect={() => void downloadProject(project.id, project.name).catch((e) => toast((e as Error).message, { tone: "error" }))}>
              <Download /> Download the code
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-danger focus:text-danger" onSelect={() => setAsking(true)}>
            <Trash2 className="!text-danger" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Delete “${project.name}”?`}
        description={
          local
            ? "Its instructions, files and coding tasks are removed from this browser. Its chats stay, and so does the folder on your computer."
            : "Its instructions, files, code and coding tasks are removed from this browser, and cannot be brought back. Its chats stay."
        }
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          setAsking(false);
          try {
            onDeleted?.();
            await deleteWholeProject(project.id);
            toast(`Deleted ${project.name}`);
          } catch (e) {
            toast(`${project.name} could not be deleted: ${(e as Error).message}`, { tone: "error" });
          }
        }}
      />
    </>
  );
}
