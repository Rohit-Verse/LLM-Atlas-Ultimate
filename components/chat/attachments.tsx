"use client";

/** Files in a conversation: what a person sends with a message, and the pictures Atlas makes. */

import * as React from "react";
import { Download, FileText, Image as ImageIcon, Table2, X } from "lucide-react";
import { Chip } from "@/components/conversation/composer-box";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import type { Attachment } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

const TABLES = new Set(["csv", "xlsx"]);

/** A file that goes with a message. It opens to show what Atlas can read of it. */
export function AttachmentChip({ att, onRemove }: { att: Attachment; onRemove?: () => void }) {
  const [open, setOpen] = React.useState(false);
  const picture = att.kind === "image" && att.dataUrl;
  const Icon = att.kind === "image" ? ImageIcon : TABLES.has(att.kind) ? Table2 : FileText;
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
          onClick={att.text ? () => setOpen(true) : undefined}
        >
          {att.failed ? `${att.name} could not be read` : att.name}
        </Chip>
      )}
      <Viewer att={att} open={open} onOpenChange={setOpen} />
    </>
  );
}

function Viewer({ att, open, onOpenChange }: { att: Attachment; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] max-w-3xl grid-rows-[auto_minmax(0,1fr)]">
        <DialogTitle className="truncate pr-8 text-base">{att.name}</DialogTitle>
        <DialogDescription className="sr-only">{att.dataUrl ? "The picture" : "What Atlas can read of this file"}</DialogDescription>
        {att.dataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={att.dataUrl} alt={att.name} className="mx-auto max-h-full max-w-full rounded-lg object-contain" />
        ) : (
          <pre className="overflow-auto whitespace-pre-wrap break-words rounded-lg bg-code p-3 font-mono text-xs leading-relaxed">{att.text}</pre>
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
      {open && <Viewer att={open} open onOpenChange={(o) => !o && setOpen(null)} />}
    </div>
  );
}
