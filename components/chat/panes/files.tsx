"use client";

/** Everything this chat has that can be opened or taken away: what Atlas made, and what was attached. */

import * as React from "react";
import { ArrowLeft, Download, Files, Loader2, Table2, type LucideIcon } from "lucide-react";
import { SortTable, numberIn, type SortColumn, type SortRow } from "@/components/charts/sort-table";
import { AttachmentViewer, attachmentIcon, takeBack } from "@/components/chat/attachments";
import { fileIcon, isPicture, useProducedUrl, useSaveProduced, type ProducedFile } from "@/components/chat/file-chips";
import { CopyButton } from "@/components/conversation/message";
import { Empty } from "@/components/page/states";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { readBlob } from "@/lib/chat/files/blob-repo";
import { isDocument, isTable } from "@/lib/chat/file-kinds";
import { fileName, saveFile } from "@/lib/chat/files/save";
import { sizeText } from "@/lib/chat/files/size";
import { csvToXlsx, parseDelimited } from "@/lib/chat/files/xlsx";
import type { Attachment } from "@/lib/chat/types";

// What it takes to open a workbook is fetched when one is opened.
const OfficeView = React.lazy(() => import("@/components/chat/office-view"));

/** A text file of the chat. */
export interface ChatFile {
  path: string;
  text: string;
}

export function ChatFilesPane({
  conversationId,
  texts,
  produced,
  attached,
  onPreview,
  open,
  onOpen,
}: {
  conversationId: string | null;
  texts: ChatFile[];
  /** What tools made that is not text. */
  produced: ProducedFile[];
  /** What the person sent along. */
  attached: Attachment[];
  /** Look at one in the Preview pane. */
  onPreview: (path: string) => void;
  /** The table, document or picture that is open here. */
  open: string | null;
  onOpen: (path: string | null) => void;
}) {
  const text = texts.find((f) => f.path === open);
  if (text) return <TableFile path={text.path} text={text.text} onBack={() => onOpen(null)} />;
  const picture = conversationId ? produced.find((f) => f.path === open && isPicture(f)) : undefined;
  if (picture) return <PictureFile conversationId={conversationId!} file={picture} onBack={() => onOpen(null)} />;
  const document = conversationId ? produced.find((f) => f.path === open && isDocument(f.path)) : undefined;
  // Made again while it is open, it has another size, and is read again.
  if (document) return <DocumentFile key={`${document.path}:${document.size}`} conversationId={conversationId!} file={document} onBack={() => onOpen(null)} />;

  if (!texts.length && !produced.length && !attached.length) {
    return (
      <div className="grid h-full place-items-center">
        <Empty icon={Files} title="No files yet">
          What Atlas makes in this chat is kept here, and so are the files you attach. Ask for one, such as “put this in a spreadsheet”.
        </Empty>
      </div>
    );
  }
  return (
    <ul className="h-full overflow-y-auto px-2 py-2">
      {texts.map((f) => (
        <li key={f.path}>
          <FileRow path={f.path} size={new Blob([f.text]).size} onOpen={() => (isTable(f.path) ? onOpen(f.path) : onPreview(f.path))}>
            {isTable(f.path) && (
              <IconButton label="Save as Excel" onClick={() => void saveAsExcel(f.path, f.text)}>
                <Table2 />
              </IconButton>
            )}
            <IconButton label="Download" onClick={() => saveFile(f.text, fileName(f.path), "text/plain")}>
              <Download />
            </IconButton>
          </FileRow>
        </li>
      ))}
      {conversationId &&
        produced.map((f) => (
          <li key={f.path}>
            <ProducedRow conversationId={conversationId} file={f} onOpen={isPicture(f) || isDocument(f.path) ? () => onOpen(f.path) : undefined} />
          </li>
        ))}
      {attached.length > 0 && <li className="px-2.5 pb-1 pt-4 text-xs text-muted-foreground first:pt-1">You attached</li>}
      {attached.map((a) => (
        <li key={a.id}>
          <AttachedRow att={a} />
        </li>
      ))}
    </ul>
  );
}

function AttachedRow({ att }: { att: Attachment }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <FileRow path={att.name} icon={attachmentIcon(att)} size={att.size} onOpen={() => setOpen(true)}>
        <IconButton label="Download" onClick={() => takeBack(att)}>
          <Download />
        </IconButton>
      </FileRow>
      <AttachmentViewer att={att} open={open} onOpenChange={setOpen} />
    </>
  );
}

async function saveAsExcel(path: string, text: string) {
  const name = fileName(path).replace(/\.[^.]+$/, "");
  try {
    saveFile(await csvToXlsx(text, name), `${name}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  } catch {
    toast("This table could not be turned into an Excel file.", { tone: "error" });
  }
}

function FileRow({ path, icon, size, onOpen, children }: { path: string; icon?: LucideIcon; size: number; /** Missing when there is nothing here that can show it. */ onOpen?: () => void; children: React.ReactNode }) {
  const Icon = icon ?? fileIcon(path);
  const dir = path.slice(0, path.length - fileName(path).length);
  const name = (
    <>
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-left">
        {dir && <span className="text-muted-foreground">{dir}</span>}
        {fileName(path)}
      </span>
      <span className="tnum shrink-0 text-xs text-muted-foreground">{sizeText(size)}</span>
    </>
  );
  return (
    <div className="flex min-h-10 items-center gap-0.5 rounded-lg pr-1 text-sm transition-colors focus-within:bg-surface-2 hover:bg-surface-2">
      {onOpen ? (
        <button type="button" onClick={onOpen} title={path} className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60">
          {name}
        </button>
      ) : (
        <span title={path} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5">
          {name}
        </span>
      )}
      {children}
    </div>
  );
}

function ProducedRow({ conversationId, file, onOpen }: { conversationId: string; file: ProducedFile; onOpen?: () => void }) {
  const { state, save } = useSaveProduced(conversationId, file.path);
  return (
    <>
      <FileRow path={file.path} size={file.size} onOpen={onOpen}>
        <IconButton label="Download" onClick={save} disabled={state === "busy"}>
          {state === "busy" ? <Loader2 className="animate-spin" /> : <Download />}
        </IconButton>
      </FileRow>
      {state === "gone" && <p className="px-2.5 pb-2 pl-9 text-xs text-danger">This file is no longer stored in this browser. Ask Atlas to make it again.</p>}
    </>
  );
}

/** One file with the way back to the list. */
function Open({ path, onBack, actions, children }: { path: string; onBack: () => void; actions: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <IconButton label="All files" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <span className="min-w-0 flex-1 truncate text-sm" title={path}>
          {path}
        </span>
        {actions}
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-3">{children}</div>
    </div>
  );
}

function TableFile({ path, text, onBack }: { path: string; text: string; onBack: () => void }) {
  return (
    <Open
      path={path}
      onBack={onBack}
      actions={
        <>
          <CopyButton text={text} label="Copy" />
          <IconButton label="Save as Excel" onClick={() => void saveAsExcel(path, text)}>
            <Table2 />
          </IconButton>
          <IconButton label="Download" onClick={() => saveFile(text, fileName(path), "text/plain")}>
            <Download />
          </IconButton>
        </>
      }
    >
      <TableText path={path} text={text} />
    </Open>
  );
}

/** Rows past this are for a spreadsheet, not for reading here. */
const ROWS_SHOWN = 500;

function TableText({ path, text }: { path: string; text: string }) {
  const { columns, rows, more } = React.useMemo(() => {
    const [head = [], ...lines] = parseDelimited(text, /\.tsv$/i.test(path) ? "\t" : ",").filter((l) => l.some((c) => c.trim()));
    const numeric = head.map((_, i) => {
      const said = lines.map((l) => l[i]?.trim() ?? "").filter(Boolean);
      return said.length > 0 && said.every((t) => numberIn(t) !== null);
    });
    return {
      columns: head.map<SortColumn>((label, i) => ({ label, numeric: numeric[i] })),
      rows: lines.slice(0, ROWS_SHOWN).map<SortRow>((l, r) => ({
        id: String(r),
        cells: head.map((_, i) => {
          const t = l[i]?.trim() ?? "";
          return { value: !t ? null : numeric[i] ? numberIn(t) : t, show: t };
        }),
      })),
      more: Math.max(0, lines.length - ROWS_SHOWN),
    };
  }, [path, text]);
  return (
    <>
      <SortTable columns={columns} rows={rows} label={path} />
      {more > 0 && <p className="py-3 text-sm text-muted-foreground">{more.toLocaleString("en-US")} more rows are in the file. Download it to see them all.</p>}
    </>
  );
}

function DocumentFile({ conversationId, file, onBack }: { conversationId: string; file: ProducedFile; onBack: () => void }) {
  const { save } = useSaveProduced(conversationId, file.path);
  return (
    <Open
      path={file.path}
      onBack={onBack}
      actions={
        <IconButton label="Download" onClick={save}>
          <Download />
        </IconButton>
      }
    >
      <React.Suspense>
        <OfficeView name={file.path} load={() => readBlob(conversationId, file.path).then((row) => row && new Blob([row.bytes]))} />
      </React.Suspense>
    </Open>
  );
}

function PictureFile({ conversationId, file, onBack }: { conversationId: string; file: ProducedFile; onBack: () => void }) {
  const url = useProducedUrl(conversationId, file.path);
  const { save } = useSaveProduced(conversationId, file.path);
  return (
    <Open
      path={file.path}
      onBack={onBack}
      actions={
        <IconButton label="Download" onClick={save}>
          <Download />
        </IconButton>
      }
    >
      {url === null ? (
        <p className="py-6 text-center text-sm text-muted-foreground">This picture is no longer stored in this browser.</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        url && <img src={url} alt={fileName(file.path)} className="mx-auto max-w-full rounded-lg" />
      )}
    </Open>
  );
}
