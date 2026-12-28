"use client";

/** The start of a task in Atlas Code: say what is wanted, and where. */

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Folder, FolderPlus } from "lucide-react";
import { Busy, useAddProject } from "@/components/code/add-project";
import { CodeComposer } from "@/components/code/composer";
import { Starting } from "@/components/code/starting";
import { useCodeShell } from "@/components/code/shell";
import { Suggestion, Thread } from "@/components/conversation/thread";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Header } from "@/components/workbench/header";
import { newProject } from "@/lib/code/project/actions";
import { codeFor } from "@/lib/projects/actions";
import { PROJECTS_HREF } from "@/lib/projects/links";
import { useProjects } from "@/lib/projects/use-projects";
import { projectNameFor } from "@/lib/code/project/name";
import { PROJECT_TEMPLATES } from "@/lib/code/project/templates";
import { useDraft } from "@/lib/hooks/use-draft";
import { useUnsentList } from "@/lib/hooks/use-unsent";
import { useLandscape } from "@/lib/relief/stage";

/** Filled into the box, so they can be changed before they are sent. */
const IDEAS = [
  { label: "A web app", text: "Build a kanban board with drag and drop that remembers its cards after a reload" },
  { label: "A game", text: "Build a snake game with a score, levels that get faster, and touch controls" },
  { label: "A landing page", text: "Build a landing page for a small coffee roastery, with a menu and opening hours" },
  { label: "A script", text: "Write a Python script that reads a CSV file and reports what stands out in it" },
];
const RECENT = 6;

export function CodeHome() {
  const shell = useCodeShell();
  const router = useRouter();
  const asked = useSearchParams().get("project");
  const { projects } = useProjects();

  /** Null is a new project. */
  const [target, setTarget] = React.useState<string | null>(asked);
  React.useEffect(() => setTarget(asked), [asked]);
  const project = projects.find((p) => p.id === target) ?? null;
  const add = useAddProject(setTarget);

  const [text, setText] = useDraft("code:home");
  const [files, setFiles] = useUnsentList<File>("code:home:files");
  const { brought, taken } = shell;
  React.useEffect(() => {
    if (!brought) return;
    if (brought.text) setText(brought.text);
    setFiles(brought.files);
    taken();
  }, [brought, taken, setText, setFiles]);

  /** What was sent, on screen while the workspace it runs in is opening. */
  const [sent, setSent] = React.useState<string | null>(null);
  const starting = sent ?? shell.opening;
  useLandscape(starting === null ? "code" : null);

  const start = () => {
    const said = text.trim();
    const attached = files;
    if ((!said && !attached.length) || starting !== null) return;
    shell.startTask(async () => {
      setSent(said);
      setText("");
      setFiles([]);
      try {
        if (project) await codeFor(project.id);
        const id = project?.id ?? (await newProject(projectNameFor(said), "empty", PROJECT_TEMPLATES.find((t) => t.id === "empty")!.files));
        return { projectId: id, text: said, files: attached };
      } catch (e) {
        // Back in the box, or it would have to be typed again.
        setSent(null);
        setText(said);
        setFiles(attached);
        throw e;
      }
    });
  };

  return (
    <>
      <Header title={null} />
      <div className="min-h-0 flex-1">
        <Thread
          turns={starting === null ? null : <Starting text={starting} />}
          resetKey="home"
          running={starting !== null}
          greeting={<h1 className="font-display text-headline text-foreground">What are we building?</h1>}
          onFiles={(list) => setFiles((f) => [...f, ...Array.from(list)])}
          composer={
            <CodeComposer
              value={text}
              onChange={setText}
              onSend={start}
              onFiles={(list) => setFiles((f) => [...f, ...list])}
              files={files}
              onRemoveFile={(i) => setFiles((f) => f.filter((_, n) => n !== i))}
              disabled={!!add.busy || starting !== null}
              placeholder={project ? `What should change in ${project.name}?` : "Describe what you want built"}
              paths={NO_PATHS}
              focusKey={target ?? "new"}
              onComputer={!!project?.code?.local}
              left={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Project: ${project?.name ?? "New project"}`}
                      className="inline-flex h-9 min-w-0 max-w-[11rem] shrink items-center gap-1.5 rounded-full px-2.5 text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-surface-2 sm:max-w-[15rem]"
                    >
                      {add.busy ? (
                        <Busy>{add.busy}</Busy>
                      ) : (
                        <>
                          {project ? <Folder className="size-4 shrink-0" aria-hidden /> : <FolderPlus className="size-4 shrink-0" aria-hidden />}
                          <span className="truncate max-sm:sr-only">{project?.name ?? "New project"}</span>
                          <ChevronDown className="size-3.5 shrink-0 max-sm:hidden" aria-hidden />
                        </>
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="start" className="w-72">
                    <DropdownMenuItem onSelect={() => setTarget(null)}>
                      <FolderPlus /> <span className="flex-1">New project</span>
                      {!project && <Check aria-hidden />}
                    </DropdownMenuItem>
                    {projects.slice(0, RECENT).map((p) => (
                      <DropdownMenuItem key={p.id} onSelect={() => setTarget(p.id)}>
                        <Folder /> <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        {p.id === project?.id && <Check aria-hidden />}
                      </DropdownMenuItem>
                    ))}
                    {projects.length > RECENT && (
                      <DropdownMenuItem onSelect={() => router.push(PROJECTS_HREF)}>
                        <span className="pl-6 text-muted-foreground">All {projects.length} projects</span>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    {add.items}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          }
          suggestions={
            !project && (
              <div className="flex flex-wrap justify-center gap-2">
                {IDEAS.map((i) => (
                  <Suggestion key={i.label} onClick={() => setText(i.text)}>
                    {i.label}
                  </Suggestion>
                ))}
              </div>
            )
          }
        />
      </div>
      {add.ui}
    </>
  );
}

const NO_PATHS: readonly string[] = [];
