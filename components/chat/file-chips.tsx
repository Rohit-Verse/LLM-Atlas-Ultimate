"use client";

/** The files a reply made, offered where the person is reading. */

import * as React from "react";
import { Download, FileSpreadsheet, FileText, FileType, Image as ImageIcon, Loader2, Package, Presentation, type LucideIcon } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { readBlob } from "@/lib/chat/files/blob-repo";
import { fileName, saveProduced } from "@/lib/chat/files/save";
import { sizeText } from "@/lib/chat/files/size";
import { isDocument } from "@/lib/chat/file-kinds";
import { cn } from "@/lib/utils";

export interface ProducedFile {
  path: string;
  size: number;
  mime: string;
}

export const isPicture = (f: ProducedFile): boolean => f.mime.startsWith("image/");

export function fileIcon(path: string): LucideIcon {
  if (/\.(xlsx?|csv|tsv|parquet)$/i.test(path)) return FileSpreadsheet;
  if (/\.(docx?|pdf|txt|md)$/i.test(path)) return FileText;
  if (/\.pptx?$/i.test(path)) return Presentation;
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) return ImageIcon;
  if (/\.(zip|tar|gz)$/i.test(path)) return Package;
  return FileType;
}

/**
 * Saving a file a tool made. Its bytes are read when it is asked for, not
 * held: a conversation can hold a hundred megabytes of them.
 */
export function useSaveProduced(conversationId: string, path: string) {
  const [state, setState] = React.useState<"idle" | "busy" | "gone">("idle");
  const save = () => {
    setState("busy");
    void saveProduced(conversationId, path)
      .catch(() => false)
      .then((ok) => setState(ok ? "idle" : "gone"));
  };
  return { state, save };
}

/** An address for a stored file, for as long as it is on screen. Undefined while it is read, null when it is gone. */
export function useProducedUrl(conversationId: string, path: string): string | null | undefined {
  const [url, setUrl] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => {
    let made: string | null = null;
    let current = true;
    setUrl(undefined);
    void readBlob(conversationId, path)
      .catch(() => null)
      .then((row) => {
        if (!current) return;
        made = row ? URL.createObjectURL(new Blob([row.bytes], { type: row.mime })) : null;
        setUrl(made);
      });
    return () => {
      current = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [conversationId, path]);
  return url;
}

/** A picture a tool drew, such as a chart from Python. It is part of the answer, so it is shown. */
function ProducedPicture({ conversationId, file }: { conversationId: string; file: ProducedFile; onOpen?: (path: string) => void }) {
  const url = useProducedUrl(conversationId, file.path);
  const { save } = useSaveProduced(conversationId, file.path);
  if (url === null) return <FileChip conversationId={conversationId} file={file} />;
  return (
    <figure className="group/img relative w-full overflow-hidden rounded-xl border border-border bg-surface">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={fileName(file.path)} className="mx-auto block max-h-[32rem] max-w-full object-contain" />
      ) : (
        <div className="h-48" />
      )}
      <IconButton
        label="Download"
        side="top"
        onClick={save}
        // There is no hover on touch, so it is always there on a phone.
        className="absolute right-2 top-2 border border-border bg-background transition-opacity focus-visible:opacity-100 sm:opacity-0 sm:group-hover/img:opacity-100"
      >
        <Download />
      </IconButton>
    </figure>
  );
}

function FileChip({ conversationId, file, onOpen }: { conversationId: string; file: ProducedFile; onOpen?: (path: string) => void }) {
  const { state, save } = useSaveProduced(conversationId, file.path);
  const Icon = fileIcon(file.path);
  const gone = state === "gone";
  if (onOpen && isDocument(file.path) && !gone) {
    return (
      <div className="flex min-h-11 w-full max-w-md items-center gap-1 rounded-xl border border-border bg-surface pr-1.5 text-sm transition-colors focus-within:border-border-strong hover:border-border-strong">
        <button
          type="button"
          onClick={() => onOpen(file.path)}
          title={file.path}
          className="group/open flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-foreground">{fileName(file.path)}</span>
            <span className="tnum block text-2xs text-muted-foreground">{sizeText(file.size)}</span>
          </span>
          <span className="shrink-0 text-muted-foreground transition-colors group-hover/open:text-foreground">Open</span>
        </button>
        <IconButton label={`Download ${fileName(file.path)}`} onClick={save} disabled={state === "busy"}>
          {state === "busy" ? <Loader2 className="animate-spin" /> : <Download />}
        </IconButton>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={save}
      disabled={state === "busy"}
      title={file.path}
      aria-label={`Download ${fileName(file.path)}`}
      className={cn(
        "group/file inline-flex min-h-11 max-w-full items-center gap-3 rounded-xl border border-border bg-surface px-3 py-1.5 text-left text-sm transition-colors",
        "hover:border-border-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
      )}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate text-foreground">{fileName(file.path)}</span>
        <span className={cn("tnum block text-2xs", gone ? "text-danger" : "text-muted-foreground")}>{gone ? "No longer stored in this browser" : sizeText(file.size)}</span>
      </span>
      {state === "busy" ? (
        <Loader2 className="ml-1 size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
      ) : (
        <Download className="ml-1 size-4 shrink-0 text-muted-foreground group-hover/file:text-foreground" aria-hidden />
      )}
    </button>
  );
}

export function FileChips({ conversationId, files, onOpen }: { conversationId: string; files: ProducedFile[]; /** Beside the conversation, for what there is a view of. */ onOpen?: (path: string) => void }) {
  if (!files.length) return null;
  return (
    <div className="my-3 flex flex-wrap gap-2">
      {files.map((f) => {
        const Shown = isPicture(f) ? ProducedPicture : FileChip;
        return <Shown key={f.path} conversationId={conversationId} file={f} onOpen={onOpen} />;
      })}
    </div>
  );
}
