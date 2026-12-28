"use client";

/** Every project of this browser. */

import * as React from "react";
import { useLandscape } from "@/lib/relief/stage";
import { ChevronDown, FolderPlus, Search } from "lucide-react";
import { Cover } from "@/components/charts/cover";
import { Busy, useAddProject } from "@/components/code/add-project";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { NewProject } from "@/components/projects/new-project";
import { ProjectMenu } from "@/components/projects/project-menu";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { RenameField } from "@/components/workbench/recents";
import { useGo } from "@/components/workbench/use-go";
import { useMounted } from "@/lib/hooks/use-media-query";
import { renameProject } from "@/lib/projects/actions";
import type { WholeProject } from "@/lib/projects/join";
import { projectPageHref } from "@/lib/projects/links";
import { useProjects } from "@/lib/projects/use-projects";
import { useChatStore } from "@/lib/store/chat-store";
import { timeAgo } from "@/lib/utils";

/** With fewer than this, they are all on screen anyway. */
const SEARCH_FROM = 9;

const some = (n: number, what: string) => (n ? [`${n} ${what}${n === 1 ? "" : "s"}`] : []);

function inside(p: WholeProject, chats: number): string {
  const what = [...some(chats, "chat"), ...some(p.code?.tasks?.length ?? 0, "coding task"), ...some(p.files.length, "file")];
  return what.join(", ") || (p.code ? "Only code so far" : "Nothing in it yet");
}

/** What it is for, or where it comes from. */
const about = (p: WholeProject): string =>
  p.instructions.trim().split("\n")[0] || (p.code?.local ? p.code.local.root : p.code?.github ? `${p.code.github.owner}/${p.code.github.repo} on GitHub` : "");

export function ProjectsClient() {
  const { go } = useGo();
  const mounted = useMounted();
  const { projects, ready, error } = useProjects();
  const conversations = useChatStore((s) => s.conversations);
  React.useEffect(() => void useChatStore.getState().init(), []);
  const chats = React.useMemo(() => {
    const n = new Map<string, number>();
    for (const c of conversations) if (c.projectId) n.set(c.projectId, (n.get(c.projectId) ?? 0) + 1);
    return n;
  }, [conversations]);

  const [naming, setNaming] = React.useState(false);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const add = useAddProject((id) => go(projectPageHref(id)));
  const q = query.trim().toLowerCase();
  const shown = q ? projects.filter((p) => `${p.name} ${p.instructions}`.toLowerCase().includes(q)) : projects;

  const bring = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={!!add.busy}>
          {add.busy ? (
            <Busy>{add.busy}</Busy>
          ) : (
            <>
              Bring in code <ChevronDown />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {add.items}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const make = (
    <Button variant="primary" onClick={() => setNaming(true)}>
      New project
    </Button>
  );

  useLandscape(mounted && ready && !projects.length ? "projects" : null);

  return (
    <Page
      title="Projects"
      heading="Projects"
      about="Instructions, files, chats and coding tasks that belong together."
      tools={
        mounted && projects.length > 0 ? (
          <>
            {bring}
            {make}
          </>
        ) : undefined
      }
    >
      {add.ui}
      <NewProject open={naming} onOpenChange={setNaming} onMade={(id) => go(projectPageHref(id))} />
      {error && (
        <p role="alert" className="mb-5 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
          The code of the projects could not be read: {error}
        </p>
      )}
      {!mounted || (!ready && !projects.length) ? (
        <div className="min-h-64" />
      ) : !projects.length ? (
        <Empty
          icon={FolderPlus}
          title="No projects yet"
          actions={
            <>
              {make}
              {bring}
            </>
          }
          className="py-16"
        >
          Say once how Atlas should work and add the files it should know. Every chat and coding task in the project then starts from there.
        </Empty>
      ) : (
        <>
          {projects.length >= SEARCH_FROM && (
            <div className="relative mb-5 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a project" aria-label="Find a project" className="pl-9" />
            </div>
          )}
          {!shown.length && <p className="py-10 text-center text-sm text-muted-foreground">No project has “{query.trim()}” in its name or instructions.</p>}
          <ul className="grid gap-4 sm:grid-cols-2 min-[1000px]:grid-cols-3">
            {shown.map((p) => (
              <li key={p.id} className="group relative overflow-hidden rounded-xl border border-border bg-surface transition-colors hover:border-border-strong">
                <Cover name={p.name} width={420} height={96} />
                <div className="px-4 pb-3.5 pt-3">
                  <div className="flex items-center gap-1">
                    {renaming === p.id ? (
                      <RenameField
                        label="Project name"
                        value={p.name}
                        className="relative z-10 min-w-0 flex-1"
                        onDone={(name) => {
                          setRenaming(null);
                          if (name && name !== p.name) void renameProject(p.id, name);
                        }}
                      />
                    ) : (
                      <h2 className="min-w-0 flex-1 truncate text-body font-semibold">
                        {/* The whole card is the link. */}
                        <AppLink href={projectPageHref(p.id)} className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring/60">
                          {p.name}
                        </AppLink>
                      </h2>
                    )}
                    <ProjectMenu project={p} onRename={() => setRenaming(p.id)} className="relative z-10 -mr-1.5" />
                  </div>
                  <p className="mt-0.5 h-5 truncate text-sm text-soft">{about(p)}</p>
                  <p className="mt-2 flex justify-between gap-3 text-xs text-muted-foreground">
                    <span className="truncate">{inside(p, chats.get(p.id) ?? 0)}</span>
                    <span className="shrink-0">{timeAgo(p.updatedAt)}</span>
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-sm text-muted-foreground">Projects are kept in this browser.</p>
        </>
      )}
    </Page>
  );
}
