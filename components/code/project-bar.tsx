"use client";

import * as React from "react";
import { ChevronLeft, Download, HardDrive, Loader2 } from "lucide-react";
import { useCodeStore } from "@/lib/store/code-store";
import { downloadProject } from "@/lib/code/project/actions";
import { toast } from "@/components/ui/toast";
import { AppLink } from "@/components/nav/app-link";

/** The open project's name, the way back to all projects, and export. */
export function ProjectBar() {
  const project = useCodeStore((s) => s.project);
  const flushFiles = useCodeStore((s) => s.flushFiles);
  const [busy, setBusy] = React.useState(false);

  async function exportZip() {
    if (!project) return;
    setBusy(true);
    try {
      await flushFiles();
      await downloadProject(project.id, project.name);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, { tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
      <AppLink
        href="/code"
        title="All projects"
        aria-label="All projects"
        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
      >
        <ChevronLeft className="size-4" />
      </AppLink>
      <p className="flex min-w-0 flex-1 items-center gap-1 truncate text-xs font-medium" title={project?.local?.root ?? project?.name}>
        {project?.local && <HardDrive className="size-3.5 shrink-0 text-muted-foreground" aria-label="On this computer" />}
        <span className="truncate">{project?.name ?? "…"}</span>
      </p>
      {!project?.local && (
      <button
        onClick={exportZip}
        disabled={!project || busy}
        title="Download as .zip"
        aria-label="Download project as zip"
        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-40"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
      </button>
      )}
    </div>
  );
}
