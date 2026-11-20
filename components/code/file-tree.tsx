"use client";

import * as React from "react";
import {
  ChevronRight,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  ListCollapse,
  Pencil,
  Trash2,
} from "lucide-react";
import { ContextMenu, type ContextMenuItem } from "@/components/ui/context-menu";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

/** Paths (and empty folders) as a sorted tree: folders first, then files. */
export function buildTree(paths: readonly string[], dirs: readonly string[] = []): TreeNode[] {
  const root: TreeNode[] = [];
  const insert = (full: string, isDir: boolean) => {
    const parts = full.split("/");
    let level = root;
    let acc = "";
    parts.forEach((part, i) => {
      acc = acc ? `${acc}/${part}` : part;
      const leafFile = i === parts.length - 1 && !isDir;
      let node = level.find((n) => n.name === part && !!n.children === !leafFile);
      if (!node) {
        node = { name: part, path: acc, children: leafFile ? undefined : [] };
        level.push(node);
      }
      if (!leafFile) level = node.children!;
    });
  };
  for (const d of dirs) insert(d, true);
  for (const p of paths) insert(p, false);
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => (!!b.children === !!a.children ? a.name.localeCompare(b.name) : a.children ? -1 : 1));
    for (const n of nodes) if (n.children) sort(n.children);
  };
  sort(root);
  return root;
}

type Draft = { kind: "file" | "folder"; parent: string } | { kind: "rename"; path: string; isDir: boolean };

export interface FileTreeProps {
  paths: string[];
  extraDirs: string[];
  activePath: string;
  changed: Record<string, "new" | "modified">;
  onSelect: (p: string) => void;
  onCreateFile: (path: string) => void;
  onCreateFolder: (path: string) => void;
  onRename: (from: string, to: string) => void;
  onDelete: (path: string) => void;
}

export function FileTree(props: FileTreeProps) {
  const { paths, extraDirs } = props;
  const tree = React.useMemo(() => buildTree(paths, extraDirs), [paths, extraDirs]);
  const [closed, setClosed] = React.useState<Set<string>>(() => new Set());
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [deleting, setDeleting] = React.useState<{ path: string; isDir: boolean } | null>(null);

  const toggle = (path: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });
  const startDraft = (d: Draft) => {
    if (d.kind !== "rename" && d.parent)
      setClosed((s) => {
        const n = new Set(s);
        n.delete(d.parent);
        return n;
      });
    setDraft(d);
  };

  const commit = (value: string) => {
    const d = draft;
    setDraft(null);
    const name = value.trim().replace(/^\/+|\/+$/g, "");
    if (!d || !name) return;
    if (d.kind === "rename") {
      const parent = d.path.includes("/") ? d.path.slice(0, d.path.lastIndexOf("/")) : "";
      const to = parent ? `${parent}/${name}` : name;
      if (to !== d.path) props.onRename(d.path, to);
      return;
    }
    const full = d.parent ? `${d.parent}/${name}` : name;
    if (d.kind === "file") props.onCreateFile(full);
    else props.onCreateFolder(full);
  };

  const ctx = { ...props, closed, toggle, draft, startDraft, commit, cancel: () => setDraft(null), askDelete: setDeleting };

  return (
    <div className="py-1">
      <div className="group flex items-center gap-1 px-3 py-1.5">
        <span className="flex-1 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">Explorer</span>
        <HeaderButton title="New file" onClick={() => startDraft({ kind: "file", parent: "" })}>
          <FilePlus2 className="size-3.5" />
        </HeaderButton>
        <HeaderButton title="New folder" onClick={() => startDraft({ kind: "folder", parent: "" })}>
          <FolderPlus className="size-3.5" />
        </HeaderButton>
        <HeaderButton
          title="Collapse folders"
          onClick={() => setClosed(new Set(collectDirs(tree)))}
        >
          <ListCollapse className="size-3.5" />
        </HeaderButton>
      </div>
      <ContextMenu
        items={[
          { label: "New file", icon: FilePlus2, onSelect: () => startDraft({ kind: "file", parent: "" }) },
          { label: "New folder", icon: FolderPlus, onSelect: () => startDraft({ kind: "folder", parent: "" }) },
        ]}
        className="min-h-24"
      >
        {draft && draft.kind !== "rename" && !draft.parent && <DraftRow depth={0} kind={draft.kind} onCommit={commit} onCancel={ctx.cancel} />}
        {tree.map((n) => (
          <Node key={n.path} node={n} depth={0} ctx={ctx} />
        ))}
        {tree.length === 0 && !draft && (
          <p className="px-3 py-2 text-xs text-muted-foreground">No files yet. Right-click to add one, or ask the agent.</p>
        )}
      </ContextMenu>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={`Delete ${deleting?.path ?? ""}?`}
        description={
          deleting?.isDir
            ? "The folder and every file in it are deleted. You can get them back by rewinding to an earlier checkpoint."
            : "You can get it back by rewinding to an earlier checkpoint, or from the Changes view."
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          const d = deleting;
          setDeleting(null);
          if (d) props.onDelete(d.path);
        }}
      />
    </div>
  );
}

function collectDirs(nodes: TreeNode[]): string[] {
  return nodes.flatMap((n) => (n.children ? [n.path, ...collectDirs(n.children)] : []));
}

function HeaderButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      aria-label={rest.title}
      className="grid size-6 place-items-center rounded-md text-muted-foreground opacity-60 hover:bg-surface-2 hover:text-foreground hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-100"
    >
      {children}
    </button>
  );
}

type Ctx = FileTreeProps & {
  closed: Set<string>;
  toggle: (p: string) => void;
  draft: Draft | null;
  startDraft: (d: Draft) => void;
  commit: (v: string) => void;
  cancel: () => void;
  askDelete: (d: { path: string; isDir: boolean }) => void;
};

function Node({ node, depth, ctx }: { node: TreeNode; depth: number; ctx: Ctx }) {
  const isDir = !!node.children;
  const renaming = ctx.draft?.kind === "rename" && ctx.draft.path === node.path;
  const items: ContextMenuItem[] = [
    ...(isDir
      ? [
          { label: "New file", icon: FilePlus2, onSelect: () => ctx.startDraft({ kind: "file", parent: node.path }) },
          { label: "New folder", icon: FolderPlus, onSelect: () => ctx.startDraft({ kind: "folder", parent: node.path }) },
        ]
      : []),
    { label: "Rename", icon: Pencil, onSelect: () => ctx.startDraft({ kind: "rename", path: node.path, isDir }), separated: isDir },
    { label: "Delete", icon: Trash2, destructive: true, onSelect: () => ctx.askDelete({ path: node.path, isDir }) },
  ];
  const pad = { paddingLeft: depth * 12 + 8 };

  if (renaming) {
    return <DraftRow depth={depth} kind={isDir ? "folder" : "file"} initial={node.name} onCommit={ctx.commit} onCancel={ctx.cancel} />;
  }

  if (isDir) {
    const open = !ctx.closed.has(node.path);
    const creatingHere = ctx.draft && ctx.draft.kind !== "rename" && ctx.draft.parent === node.path;
    return (
      <div>
        <ContextMenu items={items}>
          <button
            onClick={() => ctx.toggle(node.path)}
            aria-expanded={open}
            className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs text-muted-foreground hover:bg-surface-2/50 hover:text-foreground"
            style={pad}
          >
            <ChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
            {open ? <FolderOpen className="size-3.5 shrink-0" /> : <Folder className="size-3.5 shrink-0" />}
            <span className="truncate">{node.name}</span>
          </button>
        </ContextMenu>
        {open && (
          <>
            {creatingHere && ctx.draft?.kind !== "rename" && (
              <DraftRow depth={depth + 1} kind={ctx.draft!.kind as "file" | "folder"} onCommit={ctx.commit} onCancel={ctx.cancel} />
            )}
            {node.children!.map((c) => (
              <Node key={c.path} node={c} depth={depth + 1} ctx={ctx} />
            ))}
          </>
        )}
      </div>
    );
  }

  const status = ctx.changed[node.path];
  return (
    <ContextMenu items={items}>
      <button
        onClick={() => ctx.onSelect(node.path)}
        className={cn(
          "flex w-full items-center gap-1.5 py-1 pr-2 text-xs transition-colors",
          ctx.activePath === node.path ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:bg-surface-2/50 hover:text-foreground",
        )}
        style={{ paddingLeft: depth * 12 + 20 }}
      >
        <FileCode2 className="size-3.5 shrink-0 opacity-70" />
        <span className="truncate">{node.name}</span>
        {status && (
          <span
            title={status === "new" ? "New this session" : "Changed this session"}
            className={cn("ml-auto mr-0.5 text-2xs font-semibold", status === "new" ? "text-success" : "text-amber")}
          >
            {status === "new" ? "U" : "M"}
          </span>
        )}
      </button>
    </ContextMenu>
  );
}

function DraftRow({
  depth,
  kind,
  initial = "",
  onCommit,
  onCancel,
}: {
  depth: number;
  kind: "file" | "folder";
  initial?: string;
  onCommit: (v: string) => void;
  onCancel: () => void;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  // Enter commits and unmounts the row; a blur after that must not commit twice.
  const done = React.useRef(false);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    if (v === null) onCancel();
    else onCommit(v);
  };
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // Select the name without its extension, as editors do.
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const Icon = kind === "folder" ? Folder : FileCode2;
  return (
    <div className="flex items-center gap-1.5 py-0.5 pr-2" style={{ paddingLeft: depth * 12 + (kind === "folder" ? 8 : 20) }}>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={ref}
        defaultValue={initial}
        aria-label={kind === "folder" ? "Folder name" : "File name"}
        placeholder={kind === "folder" ? "folder" : "name.ext"}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish((e.target as HTMLInputElement).value);
          if (e.key === "Escape") finish(null);
        }}
        onBlur={(e) => finish(e.target.value.trim() && e.target.value !== initial ? e.target.value : null)}
        className="h-6 min-w-0 flex-1 rounded border border-action/40 bg-surface px-1.5 font-mono text-xs outline-none"
      />
    </div>
  );
}
