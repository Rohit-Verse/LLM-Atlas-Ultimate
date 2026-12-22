"use client";

import * as React from "react";
import {
  ChevronDown,
  Download,
  FileArchive,
  FolderOpen,
  FolderPlus,
  Github,
  HardDrive,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toaster, toast } from "@/components/ui/toast";
import { deleteProject, listProjects, updateProject, type ProjectMeta } from "@/lib/code/project/repo";
import { PROJECT_TEMPLATES } from "@/lib/code/project/templates";
import { filesFromFolder, filesFromZip, nameFrom, type ImportResult } from "@/lib/code/project/transfer";
import { downloadProject, fetchGithubRepo, newProject, projectHref } from "@/lib/code/project/actions";
import { useKeysStore } from "@/lib/store/keys-store";
import { ConnectFolderDialog } from "@/components/code/connect-folder";
import { cn, timeAgo } from "@/lib/utils";

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} kB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const ORIGIN_LABEL: Record<string, string> = Object.fromEntries(PROJECT_TEMPLATES.map((t) => [t.id, t.name]));

function originLabel(origin: string, p?: ProjectMeta): string {
  if (p?.local) return `On this computer · ${p.local.root}`;
  if (origin.startsWith("github:")) return `GitHub · ${origin.slice(7)}`;
  if (origin === "zip") return "Imported zip";
  if (origin === "folder") return "Imported folder";
  return ORIGIN_LABEL[origin] ?? origin;
}

/** The Atlas Code project picker: every project in this browser, and ways to start one. */
export function ProjectsClient() {
  const [projects, setProjects] = React.useState<ProjectMeta[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [newOpen, setNewOpen] = React.useState(false);
  const [githubOpen, setGithubOpen] = React.useState(false);
  const [folderOpen, setFolderOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<ProjectMeta | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const zipRef = React.useRef<HTMLInputElement>(null);
  const folderRef = React.useRef<HTMLInputElement>(null);

  const reload = React.useCallback(() => {
    listProjects()
      .then(setProjects)
      .catch((e) => setError((e as Error).message));
  }, []);
  React.useEffect(reload, [reload]);

  const open = (id: string) => window.location.assign(projectHref(id));

  async function createFromImport(result: ImportResult & { github?: ProjectMeta["github"] }, name: string, origin: string) {
    if (!Object.keys(result.files).length) throw new Error("Nothing to import: no files were left after skipping dependencies.");
    const id = await newProject(name, origin, result.files, result.github);
    if (result.skipped) toast(`Skipped ${result.skipped} files (dependencies, git data or very large files).`);
    open(id);
  }

  async function run(label: string, task: () => Promise<void>) {
    setBusy(label);
    try {
      await task();
    } catch (e) {
      toast((e as Error).message, { tone: "error", durationMs: 6_000 });
    } finally {
      setBusy(null);
    }
  }

  const importMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" disabled={!!busy}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <FolderOpen className="size-4" />}
          {busy ?? "Import"}
          <ChevronDown className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => zipRef.current?.click()}>
          <FileArchive className="size-4" /> A .zip file
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => folderRef.current?.click()}>
          <FolderOpen className="size-4" /> A folder on this computer
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setGithubOpen(true)}>
          <Github className="size-4" /> A GitHub repository
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setFolderOpen(true)}>
          <HardDrive className="size-4" /> Work on a folder on this computer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <Toaster />
      <input
        ref={zipRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void run("Importing…", async () => createFromImport(filesFromZip(new Uint8Array(await f.arrayBuffer())), nameFrom(f.name), "zip"));
        }}
      />
      <input
        ref={folderRef}
        type="file"
        className="hidden"
        // Non-standard but supported by every browser that runs WebContainer.
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        multiple
        onChange={(e) => {
          const list = e.target.files;
          if (!list?.length) return;
          const files = Array.from(list);
          e.target.value = "";
          const top = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0] || "Imported folder";
          void run("Importing…", async () => createFromImport(await filesFromFolder(files), nameFrom(top), "folder"));
        }}
      />

      <header className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">Code projects</h1>
          <p className="text-sm text-muted-foreground">
            Each project is saved in this browser, with its files, conversations and checkpoints.
          </p>
        </div>
        {importMenu}
        <Button variant="primary" onClick={() => setNewOpen(true)}>
          <Plus className="size-4" /> New project
        </Button>
      </header>

      {error && (
        <p className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          Could not read projects: {error}
        </p>
      )}

      {projects === null && !error && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Loading projects…
        </div>
      )}

      {projects?.length === 0 && (
        <section>
          <p className="mb-3 text-sm text-muted-foreground">No projects yet. Start from one of these:</p>
          <TemplateGrid
            onPick={(t) => run("Creating…", async () => open(await newProject(t.name, t.id, t.files)))}
            disabled={!!busy}
          />
        </section>
      )}

      {projects && projects.length > 0 && (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface/60">
          {projects.map((p) => (
            <li key={p.id} className="group flex items-center gap-3 px-4 py-3 hover:bg-surface-2/50">
              <FolderPlus className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                {renaming === p.id ? (
                  <RenameInput
                    initial={p.name}
                    onDone={async (name) => {
                      setRenaming(null);
                      if (name && name !== p.name) {
                        await updateProject(p.id, { name });
                        reload();
                      }
                    }}
                  />
                ) : (
                  <a href={projectHref(p.id)} className="block truncate text-sm font-medium hover:text-action">
                    {p.name}
                  </a>
                )}
                <p className="truncate text-2xs text-muted-foreground">
                  {p.local
                    ? `${originLabel(p.origin, p)} · opened ${timeAgo(p.openedAt)}`
                    : `${originLabel(p.origin)} · ${p.fileCount} file${p.fileCount === 1 ? "" : "s"} · ${fmtBytes(p.bytes)} · opened ${timeAgo(p.openedAt)}`}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => open(p.id)}>
                Open
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    aria-label={`More actions for ${p.name}`}
                    className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-surface-3 hover:text-foreground"
                  >
                    <MoreHorizontal className="size-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setRenaming(p.id)}>
                    <Pencil className="size-4" /> Rename
                  </DropdownMenuItem>
                  {!p.local && (
                    <DropdownMenuItem onSelect={() => void run("Exporting…", () => downloadProject(p.id, p.name))}>
                      <Download className="size-4" /> Download .zip
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-danger" onSelect={() => setDeleting(p)}>
                    <Trash2 className="size-4" /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <NewProjectDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreate={(name, t) => run("Creating…", async () => open(await newProject(name, t.id, t.files)))}
      />
      <ConnectFolderDialog open={folderOpen} onOpenChange={setFolderOpen} />
      <GithubDialog
        open={githubOpen}
        onOpenChange={setGithubOpen}
        onImport={(repo) =>
          run("Downloading…", async () => {
            setGithubOpen(false);
            const r = await fetchGithubRepo(repo, useKeysStore.getState().githubKey || undefined);
            await createFromImport(r, r.name, `github:${repo.replace(/^https?:\/\/github\.com\//i, "")}`);
          })
        }
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={deleting?.local ? `Remove “${deleting.name}” from Atlas?` : `Delete “${deleting?.name ?? ""}”?`}
        description={
          deleting?.local
            ? "Its conversations and checkpoints are removed from this browser. The folder and its files on your computer are not touched."
            : "Its files, conversations and checkpoints are removed from this browser. This cannot be undone. Download it first if you want a copy."
        }
        confirmLabel={deleting?.local ? "Remove" : "Delete project"}
        destructive
        onConfirm={async () => {
          const p = deleting;
          setDeleting(null);
          if (!p) return;
          await deleteProject(p.id);
          reload();
          toast(`Deleted ${p.name}.`);
        }}
      />
    </main>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string) => void }) {
  const [v, setV] = React.useState(initial);
  return (
    <input
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(v.trim());
        if (e.key === "Escape") onDone(initial);
      }}
      onBlur={() => onDone(v.trim())}
      aria-label="Project name"
      className="h-7 w-full max-w-sm rounded-md border border-border bg-surface px-2 text-sm outline-none focus:border-action/40"
    />
  );
}

function TemplateGrid({
  selected,
  onPick,
  disabled,
}: {
  selected?: string;
  onPick: (t: (typeof PROJECT_TEMPLATES)[number]) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {PROJECT_TEMPLATES.map((t) => (
        <button
          key={t.id}
          disabled={disabled}
          onClick={() => onPick(t)}
          aria-pressed={selected ? selected === t.id : undefined}
          className={cn(
            "rounded-xl border border-border bg-surface/60 p-3 text-left transition-colors hover:border-action/40 disabled:opacity-60",
            selected === t.id && "border-action/60 bg-action/5",
          )}
        >
          <p className="text-sm font-medium">{t.name}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t.description}</p>
        </button>
      ))}
    </div>
  );
}

function NewProjectDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreate: (name: string, t: (typeof PROJECT_TEMPLATES)[number]) => void;
}) {
  const [name, setName] = React.useState("");
  const [templateId, setTemplateId] = React.useState(PROJECT_TEMPLATES[0].id);
  const template = PROJECT_TEMPLATES.find((t) => t.id === templateId) ?? PROJECT_TEMPLATES[0];
  const submit = () => {
    onOpenChange(false);
    onCreate(name.trim() || template.name, template);
    setName("");
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Pick a starting point. You can ask the agent to change anything afterwards.</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder={template.name}
          aria-label="Project name"
        />
        <TemplateGrid selected={templateId} onPick={(t) => setTemplateId(t.id)} />
        <div className="flex justify-end">
          <Button variant="primary" onClick={submit}>
            Create
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function GithubDialog({
  open,
  onOpenChange,
  onImport,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onImport: (repo: string) => void;
}) {
  const [repo, setRepo] = React.useState("");
  const hasToken = useKeysStore((s) => !!s.githubKey);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Import from GitHub</DialogTitle>
          <DialogDescription>
            {hasToken
              ? "Uses the GitHub token from your keys, so private repositories you can read work too."
              : "Public repositories work as they are. Add a GitHub token in your keys for private ones."}
          </DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && repo.trim() && onImport(repo.trim())}
          placeholder="owner/repo or https://github.com/owner/repo"
          aria-label="Repository"
        />
        <div className="flex justify-end">
          <Button variant="primary" disabled={!repo.trim()} onClick={() => onImport(repo.trim())}>
            <Github className="size-4" /> Import
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
