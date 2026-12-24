"use client";

/** One project: ask in it, what was done in it, and what Atlas knows for it. */

import * as React from "react";
import { ArrowLeft, FileText, Github, HardDrive, Loader2, MessageSquare, Plus, SquareTerminal, X } from "lucide-react";
import { Cover } from "@/components/charts/cover";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { ProjectAsk } from "@/components/projects/project-ask";
import { ProjectMenu } from "@/components/projects/project-menu";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { RenameField } from "@/components/workbench/recents";
import { useActivity } from "@/components/workbench/use-activity";
import { useGo } from "@/components/workbench/use-go";
import { leaveFor } from "@/lib/code/leaving";
import { projectHref, taskHref } from "@/lib/code/links";
import { useMounted } from "@/lib/hooks/use-media-query";
import { addProjectFiles, removeProjectFile, renameProject } from "@/lib/projects/actions";
import type { WholeProject } from "@/lib/projects/join";
import { PROJECTS_HREF } from "@/lib/projects/links";
import { useProjects } from "@/lib/projects/use-projects";
import { useChatStore } from "@/lib/store/chat-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { cn, timeAgo } from "@/lib/utils";

export function ProjectPage({ id }: { id: string }) {
  const { go } = useGo();
  const mounted = useMounted();
  const { projects, ready } = useProjects();
  const project = mounted ? projects.find((p) => p.id === id) : undefined;
  const [naming, setNaming] = React.useState(false);
  React.useEffect(() => void useChatStore.getState().init(), []);

  if (!project) {
    return (
      <Page title="Project">
        {mounted && ready && (
          <Empty
            title="This project is not in this browser"
            className="py-20"
            actions={
              <Button variant="primary" asChild>
                <AppLink href={PROJECTS_HREF}>See all projects</AppLink>
              </Button>
            }
          >
            Projects are kept in the browser they were made in. It may be in another one, or it was deleted.
          </Empty>
        )}
      </Page>
    );
  }

  return (
    <Page title="Projects" hint={<span className="truncate text-sm text-muted-foreground">{project.name}</span>}>
      <Cover name={project.name} width={1060} height={88} className="mb-4 rounded-xl border border-border" />
      <AppLink href={PROJECTS_HREF} className="inline-flex h-8 items-center gap-1.5 rounded-lg text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All projects
      </AppLink>
      <div className="mb-6 mt-1 flex min-h-11 items-center gap-2">
        {naming ? (
          <RenameField
            label="Project name"
            value={project.name}
            className="max-w-md"
            onDone={(name) => {
              setNaming(false);
              if (name && name !== project.name) void renameProject(project.id, name);
            }}
          />
        ) : (
          <h1 className="min-w-0 break-words font-display text-headline text-balance">{project.name}</h1>
        )}
        <ProjectMenu project={project} onRename={() => setNaming(true)} onDeleted={() => go(PROJECTS_HREF)} />
      </div>
      <div className="grid gap-x-10 gap-y-9 min-[900px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <ProjectAsk project={project} />
          <Work project={project} />
        </div>
        <div className="min-w-0 space-y-8">
          <Instructions key={project.id} project={project} />
          <Files project={project} />
          {project.code && <Code project={project} />}
          <Notes project={project} />
        </div>
      </div>
    </Page>
  );
}

function Section({ title, about, action, children }: { title: string; about?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="flex-1 text-body font-semibold">{title}</h2>
        {action}
      </div>
      {about && <p className="mb-2.5 text-sm text-muted-foreground">{about}</p>}
      {children}
    </section>
  );
}

/** What was said and built in it, the newest first. */
function Work({ project }: { project: WholeProject }) {
  const { go } = useGo();
  const conversations = useChatStore((s) => s.conversations);
  const activity = useActivity();
  const rows = React.useMemo(
    () =>
      [
        ...conversations
          .filter((c) => c.projectId === project.id && !c.temporary)
          .map((c) => ({ id: c.id, title: c.title, at: c.updatedAt, kind: "Chat" as const, href: conversationPath(c.id), open: () => go(conversationPath(c.id)) })),
        ...(project.code?.tasks ?? []).map((t) => {
          const href = taskHref(project.id, t.id);
          return { id: t.id, title: t.name, at: t.updatedAt, kind: "Coding task" as const, href, open: () => leaveFor(() => go(href), { projectId: project.id, taskId: t.id }) };
        }),
      ].sort((a, b) => b.at - a.at),
    [conversations, project, go],
  );
  return (
    <section aria-labelledby="work" className="mt-9">
      <h2 id="work" className="text-body font-semibold">
        Chats and coding tasks
      </h2>
      {rows.length ? (
        <ul className="mt-1 divide-y divide-border">
          {rows.map((r) => {
            const Icon = r.kind === "Chat" ? MessageSquare : SquareTerminal;
            const now = activity.find((a) => a.href === r.href);
            return (
              <li key={r.id}>
                <a
                  href={r.href}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                    e.preventDefault();
                    r.open();
                  }}
                  className="-mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
                  <span className={cn("shrink-0 text-xs", now ? "text-action" : "text-muted-foreground")}>{now ? now.note : `${r.kind}, ${timeAgo(r.at)}`}</span>
                </a>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-3 text-sm text-muted-foreground">Nothing yet. What you start above is listed here.</p>
      )}
    </section>
  );
}

/** Saved as it is typed. */
function Instructions({ project }: { project: WholeProject }) {
  const [text, setText] = React.useState(project.instructions);
  return (
    <Section title="Instructions" about="Chat and Code both follow these.">
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          useProjectsStore.getState().ensure(project.id, project.name);
          useProjectsStore.getState().update(project.id, { instructions: e.target.value });
        }}
        rows={5}
        aria-label="Instructions"
        placeholder="How should Atlas work here? For example: answer in German, prices in euros, plain CSS only."
        className="block w-full resize-y rounded-xl border border-border-strong bg-background px-3.5 py-3 text-sm leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      />
    </Section>
  );
}

const size = (chars: number) => (chars < 1_000 ? `${chars} characters` : `${Math.round(chars / 1_000).toLocaleString("en-US")}k characters`);

function Files({ project }: { project: WholeProject }) {
  const pick = React.useRef<HTMLInputElement>(null);
  const [reading, setReading] = React.useState(false);
  const [over, setOver] = React.useState(false);
  const add = async (list: File[]) => {
    if (!list.length) return;
    setReading(true);
    try {
      useProjectsStore.getState().ensure(project.id, project.name);
      const refused = await addProjectFiles(project.id, list);
      if (refused.length) toast(refused.join(". "), { tone: "error", durationMs: 7_000 });
    } catch (e) {
      toast(`The files could not be kept: ${(e as Error).message}`, { tone: "error" });
    } finally {
      setReading(false);
    }
  };
  return (
    <Section
      title="Files"
      action={
        <Button size="sm" disabled={reading} onClick={() => pick.current?.click()}>
          {reading ? <Loader2 className="animate-spin" /> : <Plus />} {reading ? "Reading" : "Add files"}
        </Button>
      }
    >
      <input
        ref={pick}
        type="file"
        multiple
        className="hidden"
        aria-label="Files to add"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = "";
          void add(list);
        }}
      />
      <div
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void add(Array.from(e.dataTransfer.files));
        }}
        className={cn("rounded-xl", over && "bg-action/10 ring-2 ring-action")}
      >
        {project.files.length ? (
          <ul className="divide-y divide-border">
            {project.files.map((f) => (
              <li key={f.id} className="flex min-h-11 items-center gap-2.5">
                <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{f.name}</span>
                  {f.cut && <span className="block text-xs text-muted-foreground">Only its beginning was kept. Add it again to have all of it.</span>}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{size(f.chars)}</span>
                <IconButton label={`Remove ${f.name}`} side="left" onClick={() => void removeProjectFile(project.id, f.id)}>
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 rounded-xl border border-dashed border-border-strong px-4 py-5 text-center text-sm text-muted-foreground">
            Drop documents, tables or notes here. Atlas searches them when it answers.
          </p>
        )}
      </div>
    </Section>
  );
}

function Code({ project }: { project: WholeProject }) {
  const { go } = useGo();
  const code = project.code!;
  const Icon = code.local ? HardDrive : code.github ? Github : SquareTerminal;
  return (
    <Section
      title="Code"
      action={
        <Button size="sm" onClick={() => leaveFor(() => go(projectHref(project.id)), { projectId: project.id })}>
          Open
        </Button>
      }
    >
      <p className="flex items-center gap-2.5 text-sm text-soft">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate">
          {code.local
            ? code.local.root
            : `${code.fileCount} ${code.fileCount === 1 ? "file" : "files"}${code.github ? `, from ${code.github.owner}/${code.github.repo}` : ""}`}
        </span>
      </p>
    </Section>
  );
}

function Notes({ project }: { project: WholeProject }) {
  const [text, setText] = React.useState("");
  return (
    <Section title="What Atlas remembers" about="Say “remember that…” in a chat or a task of this project, or write it here.">
      {project.notes.length > 0 && (
        <ul className="mb-3 divide-y divide-border">
          {project.notes.map((n) => (
            <li key={n.id} className="flex min-h-11 items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 text-sm">{n.text}</span>
              <IconButton label="Forget this" side="left" onClick={() => useProjectsStore.getState().forget(project.id, n.id)}>
                <X />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          useProjectsStore.getState().ensure(project.id, project.name);
          useProjectsStore.getState().remember(project.id, text);
          setText("");
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Something to keep in mind" aria-label="Something to keep in mind" />
        <Button type="submit" disabled={!text.trim()}>
          Add
        </Button>
      </form>
    </Section>
  );
}
