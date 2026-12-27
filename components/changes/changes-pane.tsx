"use client";

import * as React from "react";
import { CheckCheck, Columns2, FileDiff, GitCommitVertical, MoreHorizontal, Rows2, Undo2 } from "lucide-react";
import { DiffCount } from "@/components/conversation/diff";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { viewOf, withoutPart, type FileChange, type FileView } from "@/lib/changes/view";
import type { PointedAt } from "@/lib/workbench/context";
import { FileChangeCard } from "./file-change";

export interface ChangesScope {
  value: string;
  label: string;
  /** Said when there are none. */
  none: string;
  read: () => Promise<FileChange[]>;
}

export interface ChangesPaneProps {
  /** How much is looked at: the last reply, all of it. The first is where it begins. */
  scopes: readonly ChangesScope[];
  /** Nothing can be undone while Atlas works on the files. */
  busy: boolean;
  onPoint: (what: PointedAt) => void;
  /** Files as they are to be, null for one that is to go. */
  put: (files: { path: string; to: string | null }[]) => Promise<void>;
  /** Off the list, and kept. */
  onLooked?: (paths: string[]) => void;
  onShowFile?: (path: string) => void;
  /** Where the changes can go. */
  onCommit?: { label: string; run: () => void };
}

/** With more than this the files are closed at first, so that the list can be seen. */
const OPEN_AT_FIRST = 1_200;

/**
 * What was changed, in Chat and in Code: every file with its lines. Any line
 * can be commented on, which goes into the message, and a part, a file or all
 * of it can be undone. Undoing is worked out against the file as it is now, so
 * what was changed since is never lost with it.
 */
export function ChangesPane({ scopes, busy, onPoint, put, onLooked, onShowFile, onCommit }: ChangesPaneProps) {
  const [chosen, setChosen] = React.useState(scopes[0]?.value);
  const scope = scopes.find((s) => s.value === chosen) ?? scopes[0];
  const [found, setFound] = React.useState<{ scope: string; files: { change: FileChange; view: FileView }[]; error?: string } | null>(null);
  const [closed, setClosed] = React.useState<Record<string, boolean>>({});
  const [sideBySide, setSideBySide] = React.useState(false);
  const [working, setWorking] = React.useState(false);
  const [asking, setAsking] = React.useState(false);

  // The scopes are new whenever something was changed, and only then.
  React.useEffect(() => {
    let live = true;
    void scope?.read().then(
      (files) =>
        live &&
        setFound((was) => {
          const old = new Map(was?.files.map((f) => [f.change.path, f]));
          // The same object for a file that did not change: a comment being written on it stays.
          return {
            scope: scope.value,
            files: files.map((change) => {
              const o = old.get(change.path);
              return o && o.change.before === change.before && o.change.after === change.after ? o : { change, view: viewOf(change) };
            }),
          };
        }),
      (e) => live && setFound({ scope: scope.value, files: [], error: (e as Error).message }),
    );
    return () => {
      live = false;
    };
  }, [scope]);

  const files = found?.scope === scope?.value ? found!.files : null;
  const sum = (k: "added" | "removed") => files?.reduce((n, f) => n + f.view[k], 0) ?? 0;
  const many = sum("added") + sum("removed") > OPEN_AT_FIRST;
  const blocked = busy || working;

  const change = async (list: { path: string; to: string | null }[]) => {
    setWorking(true);
    try {
      await put(list);
    } catch (e) {
      toast(`That could not be undone: ${(e as Error).message}`, { tone: "error" });
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-2 py-1">
        {scopes.length > 1 && <Segmented label="Which changes" value={scope.value} onChange={setChosen} options={scopes} />}
        <p className="tnum flex min-w-0 flex-1 items-center gap-2 truncate px-1 text-sm text-muted-foreground" role="status">
          {files && files.length > 0 && (
            <>
              {files.length} {files.length === 1 ? "file" : "files"}
              <DiffCount added={sum("added")} removed={sum("removed")} className="text-xs" />
            </>
          )}
        </p>
        {onCommit && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={onCommit.run}>
            <GitCommitVertical /> {onCommit.label}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <span>
              <IconButton label="More" disabled={!files?.length}>
                <MoreHorizontal />
              </IconButton>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onSelect={() => setSideBySide((v) => !v)}>
              {sideBySide ? <Rows2 /> : <Columns2 />} {sideBySide ? "In one column" : "Old and new side by side"}
            </DropdownMenuItem>
            {onLooked && (
              <DropdownMenuItem disabled={blocked} onSelect={() => files && onLooked(files.map((f) => f.change.path))}>
                <CheckCheck /> Looked at all of them
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={blocked} className="text-danger focus:text-danger" onSelect={() => setAsking(true)}>
              <Undo2 className="!text-danger" /> Undo all of this
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {files?.length ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <p className="border-b border-border px-3.5 py-2 text-xs text-muted-foreground">Click a line number to say something about the line. Drag for more than one.</p>
          {files.map(({ change: c, view }) => (
            <FileChangeCard
              key={c.path}
              change={c}
              view={view}
              sideBySide={sideBySide}
              open={!(closed[c.path] ?? many)}
              onOpen={(o) => setClosed((s) => ({ ...s, [c.path]: !o }))}
              busy={blocked}
              onPoint={onPoint}
              onUndo={() => void change([{ path: c.path, to: c.before }])}
              onUndoPart={(i) => void change([{ path: c.path, to: withoutPart(c, i) }])}
              onLooked={onLooked && (() => onLooked([c.path]))}
              onShowFile={onShowFile && (() => onShowFile(c.path))}
            />
          ))}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center text-sm text-muted-foreground">
          {files && (
            <>
              <FileDiff className="size-6 opacity-50" aria-hidden />
              <p className="max-w-xs">{found?.error ?? scope?.none}</p>
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Undo all of these changes?"
        description={
          <>
            {files?.length === 1 ? "The file goes" : `All ${files?.length ?? 0} files go`} back to what {files?.length === 1 ? "it was" : "they were"} before. New files are removed.
          </>
        }
        confirmLabel="Undo all"
        destructive
        onConfirm={() => files && void change(files.map(({ change: c }) => ({ path: c.path, to: c.before })))}
      />
    </div>
  );
}
