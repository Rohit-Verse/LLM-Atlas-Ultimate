"use client";

/**
 * Every way to bring a project in: from a starter, a zip, a folder, GitHub, or
 * a folder on this computer worked on in place. The menu items and the dialogs
 * they need, for whichever page wants them.
 */

import * as React from "react";
import { FileArchive, FolderOpen, FolderPlus, Github, HardDrive, Loader2 } from "lucide-react";
import { ConnectComputer } from "@/components/computer/connect";
import { connectFolder } from "@/lib/code/project/connect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { fetchGithubRepo, newProject } from "@/lib/code/project/actions";
import type { ProjectMeta } from "@/lib/code/project/repo";
import { PROJECT_TEMPLATES } from "@/lib/code/project/templates";
import { filesFromFolder, filesFromZip, nameFrom, type ImportResult } from "@/lib/code/project/transfer";
import { useCodeIndex } from "@/lib/store/code-index-store";
import { useKeysStore } from "@/lib/store/keys-store";

type Which = "new" | "github" | "computer" | null;

export function useAddProject(onAdded: (projectId: string) => void): {
  /** For a dropdown menu. */
  items: React.ReactNode;
  /** Rendered once anywhere on the page. */
  ui: React.ReactNode;
  /** What is happening, while it is. */
  busy: string | null;
} {
  const [which, setWhich] = React.useState<Which>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const zip = React.useRef<HTMLInputElement>(null);
  const folder = React.useRef<HTMLInputElement>(null);

  const run = async (label: string, make: () => Promise<string>) => {
    setBusy(label);
    try {
      const id = await make();
      await useCodeIndex.getState().load();
      onAdded(id);
    } catch (e) {
      toast((e as Error).message, { tone: "error", durationMs: 6_000 });
    } finally {
      setBusy(null);
    }
  };

  const importFiles = async (r: ImportResult & { github?: ProjectMeta["github"] }, name: string, origin: string) => {
    if (!Object.keys(r.files).length) throw new Error("There was nothing to bring in once dependencies were left out.");
    const id = await newProject(name, origin, r.files, r.github);
    if (r.skipped) toast(`Left out ${r.skipped} files: dependencies, git data or very large ones.`);
    return id;
  };

  const items = (
    <>
      <DropdownMenuItem onSelect={() => setWhich("new")}>
        <FolderPlus /> Start from a template
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => setWhich("github")}>
        <Github /> Import from GitHub
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => zip.current?.click()}>
        <FileArchive /> Import a .zip file
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => folder.current?.click()}>
        <FolderOpen /> Import a copy of a folder
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => setWhich("computer")}>
        <HardDrive /> Work in a folder on this computer
      </DropdownMenuItem>
    </>
  );

  const close = (open: boolean) => !open && setWhich(null);
  const ui = (
    <>
      <input
        ref={zip}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void run("Importing", async () => importFiles(filesFromZip(new Uint8Array(await f.arrayBuffer())), nameFrom(f.name), "zip"));
        }}
      />
      <input
        ref={folder}
        type="file"
        multiple
        className="hidden"
        // Not in the standard, but in every browser that can run the workspace.
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!files.length) return;
          const top = files[0].webkitRelativePath?.split("/")[0] || "Imported folder";
          void run("Importing", async () => importFiles(await filesFromFolder(files), nameFrom(top), "folder"));
        }}
      />
      <TemplateDialog
        open={which === "new"}
        onOpenChange={close}
        onPick={(name, t) => {
          setWhich(null);
          void run("Creating", () => newProject(name, t.id, t.files));
        }}
      />
      <GithubDialog
        open={which === "github"}
        onOpenChange={close}
        onImport={(repo) => {
          setWhich(null);
          void run("Downloading", async () => {
            const r = await fetchGithubRepo(repo, useKeysStore.getState().githubKey || undefined);
            return importFiles(r, r.name, `github:${repo.replace(/^https?:\/\/github\.com\//i, "")}`);
          });
        }}
      />
      <Dialog open={which === "computer"} onOpenChange={close}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Work in a folder on this computer</DialogTitle>
            <DialogDescription>
              A small helper lets Atlas work in one folder, with your own programs and git. It answers to this computer only, and ends when you close it.
            </DialogDescription>
          </DialogHeader>
          <ConnectComputer
            onCreds={async (creds) => {
              const id = await connectFolder(creds);
              setWhich(null);
              await useCodeIndex.getState().load();
              onAdded(id);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );

  return { items, ui, busy };
}

export function Busy({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Loader2 className="size-4 animate-spin" aria-hidden /> {children}
    </span>
  );
}

type Template = (typeof PROJECT_TEMPLATES)[number];

function TemplateDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (name: string, t: Template) => void;
}) {
  const [name, setName] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Start from a template</DialogTitle>
          <DialogDescription>Choose one to create the project. Everything in it can be changed afterwards.</DialogDescription>
        </DialogHeader>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (optional)" aria-label="Project name" />
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {PROJECT_TEMPLATES.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(name.trim() || t.name, t);
                  setName("");
                }}
                className="block w-full px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none"
              >
                <span className="block text-sm font-medium">{t.name}</span>
                <span className="block text-xs text-muted-foreground">{t.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function GithubDialog({ open, onOpenChange, onImport }: { open: boolean; onOpenChange: (v: boolean) => void; onImport: (repo: string) => void }) {
  const [repo, setRepo] = React.useState("");
  const hasToken = useKeysStore((s) => !!s.githubKey);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Import from GitHub</DialogTitle>
          <DialogDescription>
            {hasToken
              ? "Your GitHub token is used, so private repositories you can read work too."
              : "Public repositories work as they are. For private ones, add a GitHub token to your keys."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (repo.trim()) onImport(repo.trim());
          }}
        >
          <Input autoFocus value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="owner/repository, or its address" aria-label="Repository" />
          <Button type="submit" variant="primary" disabled={!repo.trim()}>
            Import
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
