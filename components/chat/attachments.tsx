"use client";

/** Files in a conversation: what a person sends with a message, and the pictures Atlas makes. */

import * as React from "react";
import { Download, FileArchive, FileText, Image as ImageIcon, MessageSquareText, MousePointerClick, Presentation, Table2, X, type LucideIcon } from "lucide-react";
import { Chip } from "@/components/conversation/composer-box";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { attachedFile } from "@/lib/chat/attachment-files";
import { isDocument } from "@/lib/chat/file-kinds";
import { saveAttached } from "@/lib/chat/files/save";
import type { Attachment, AttachmentKind } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const ICONS: Partial<Record<AttachmentKind, LucideIcon>> = { image: ImageIcon, csv: Table2, xlsx: Table2, pptx: Presentation, file: FileArchive };
export const attachmentIcon = (att: Attachment): LucideIcon => (att.pointed === "comment" ? MessageSquareText : att.pointed ? MousePointerClick : (ICONS[att.kind] ?? FileText));

/** Give a file back to whoever attached it. */
export const takeBack = (att: Attachment): void =>
  void saveAttached(att).then((ok) => {
    if (!ok) toast(`${att.name} is not on this device. It was attached on another one, or before files were kept.`, { tone: "error" });
  });

/** A file that goes with a message. It opens to show what Atlas can read of it. */
export function AttachmentChip({ att, onRemove }: { att: Attachment; onRemove?: () => void }) {
  const [open, setOpen] = React.useState(false);
  const picture = att.kind === "image" && att.dataUrl;
  const Icon = attachmentIcon(att);
  return (
    <>
      {picture ? (
        <span className="group/att relative">
          <button
            type="button"
            aria-label={`Open ${att.name}`}
            onClick={() => setOpen(true)}
            className="block overflow-hidden rounded-xl border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={att.dataUrl} alt={att.name} className={cn("object-cover", onRemove ? "size-14" : "h-28 w-auto max-w-[14rem]")} />
          </button>
          {onRemove && (
            <button
              type="button"
              aria-label={`Remove ${att.name}`}
              onClick={onRemove}
              className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <X className="size-3" aria-hidden />
            </button>
          )}
        </span>
      ) : (
        <Chip
          icon={<Icon />}
          tone={att.failed ? "bad" : "default"}
          title={att.name}
          onRemove={onRemove}
          removeLabel={`Remove ${att.name}`}
          onClick={() => setOpen(true)}
        >
          {att.failed ? `${att.name} could not be read` : att.name}
        </Chip>
      )}
      <AttachmentViewer att={att} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** What Atlas has of a file, in words. */
function said(att: Attachment): string {
  if (att.failed) return "This file did not reach Atlas.";
  if (att.dataUrl) return "";
  if (att.pointed) return "This goes to Atlas with your message.";
  if (att.kind === "file") return "This is not text, so Atlas opens it with Python when you ask about it.";
  return att.more ? `Atlas reads this part right away. The rest, ${att.more}, it opens when you ask about it.` : "";
}

// What it takes to open a workbook is fetched when one is opened.
const OfficeView = React.lazy(() => import("@/components/chat/office-view"));

export function AttachmentViewer({ att, open, onOpenChange }: { att: Attachment; open: boolean; onOpenChange: (open: boolean) => void }) {
  const note = said(att);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-1 pr-8">
          <DialogTitle className="truncate text-base">{att.name}</DialogTitle>
          <DialogDescription className={cn("text-sm", !note && "sr-only")}>{note || (att.dataUrl ? "The picture" : "What Atlas reads of this file")}</DialogDescription>
        </div>
        {att.dataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={att.dataUrl} alt={att.name} className="mx-auto max-h-full max-w-full rounded-lg object-contain" />
        ) : isDocument(att.name) && (att.file || att.fileRef) && !att.failed ? (
          <div className="min-h-[50dvh] overflow-auto">
            <React.Suspense>
              <OfficeView name={att.name} load={() => attachedFile(att)} />
            </React.Suspense>
          </div>
        ) : (
          <div className="min-h-0 overflow-auto rounded-lg bg-code empty:hidden">{att.text && <pre className="whitespace-pre-wrap break-words p-3 font-mono text-xs leading-relaxed">{att.text}</pre>}</div>
        )}
        {!att.failed && !att.pointed && (
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => takeBack(att)}>
              <Download />
              Download
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Pictures a model made. They are the answer, so they are shown at size. */
export function GeneratedImages({ images }: { images: Attachment[] }) {
  const [open, setOpen] = React.useState<Attachment | null>(null);
  return (
    <div className={cn("my-3 grid gap-2", images.length > 1 && "sm:grid-cols-2")}>
      {images.map((att) => (
        <figure key={att.id} className="group/img relative overflow-hidden rounded-xl border border-border bg-surface-2">
          <button type="button" aria-label={`Open ${att.name}`} onClick={() => setOpen(att)} className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={att.dataUrl} alt={att.name} loading="lazy" className="block max-h-[32rem] w-full object-contain" />
          </button>
          <IconButton
            label="Download"
            side="top"
            onClick={() => {
              const a = document.createElement("a");
              a.href = att.dataUrl!;
              a.download = att.name;
              a.click();
            }}
            // There is no hover on touch, so it is always there on a phone.
            className="absolute right-2 top-2 border border-border bg-background transition-opacity focus-visible:opacity-100 sm:opacity-0 sm:group-hover/img:opacity-100"
          >
            <Download />
          </IconButton>
        </figure>
      ))}
      {open && <AttachmentViewer att={open} open onOpenChange={(o) => !o && setOpen(null)} />}
    </div>
  );
}
