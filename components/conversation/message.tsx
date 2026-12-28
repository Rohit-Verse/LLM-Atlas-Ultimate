"use client";

import * as React from "react";
import { Check, ChevronLeft, ChevronRight, Copy, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";

/** Longer than this and a message folds, so one pasted log is not three screens. */
const FOLD_CHARS = 1_400;
const FOLD_LINES = 14;

/**
 * What the person said: a soft bubble on the right.
 *
 * Its actions are under it, on hover, and always there on touch, where there
 * is no hover to find them with.
 */
export function UserMessage({
  text,
  attachments,
  onEdit,
  canEdit = true,
  versions,
  note,
  children,
}: {
  text: string;
  /** Files sent with it, above the bubble. */
  attachments?: React.ReactNode;
  /** Send it again, changed. */
  onEdit?: (text: string) => void;
  canEdit?: boolean;
  versions?: { index: number; count: number; onStep: (dir: -1 | 1) => void };
  /** E.g. "Sent while working". */
  note?: string;
  /** More actions. */
  children?: React.ReactNode;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(text);
  const long = text.length > FOLD_CHARS || text.split("\n").length > FOLD_LINES;
  const [open, setOpen] = React.useState(false);

  if (editing) {
    const cancel = () => {
      setEditing(false);
      setDraft(text);
    };
    const send = () => {
      if (!draft.trim()) return;
      setEditing(false);
      onEdit?.(draft);
    };
    return (
      <div className="rounded-2xl border border-border bg-surface p-3">
        <textarea
          autoFocus
          value={draft}
          aria-label="Edit your message"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              cancel();
            }
          }}
          rows={Math.min(12, Math.max(2, draft.split("\n").length))}
          className="w-full resize-none bg-transparent text-body outline-none"
        />
        <div className="mt-2 flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={cancel}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={send} disabled={!draft.trim()}>
            Send
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="group/msg flex flex-col items-end">
      {attachments && <div className="mb-1.5 flex max-w-[85%] flex-wrap justify-end gap-1.5">{attachments}</div>}
      {text && (
        <div className="max-w-[86%] rounded-[1.125rem] rounded-br-md bg-surface-2 px-4 py-2.5 text-body text-foreground">
          <p className={cn("runs-its-way whitespace-pre-wrap break-words", long && !open && "line-clamp-[12]")}>{text}</p>
          {long && (
            <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-sm font-medium text-muted-foreground hover:text-foreground">
              {open ? "Show less" : "Show more"}
            </button>
          )}
        </div>
      )}
      {/* It lies half in the space before the answer, which is there anyway. */}
      <div className="-mb-3 mt-0.5 flex h-8 items-center gap-0.5 transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover/msg:opacity-100">
        {note && <span className="mr-1 text-2xs text-faint">{note}</span>}
        {versions && versions.count > 1 && <Versions {...versions} />}
        <CopyButton text={text} />
        {onEdit && (
          <IconButton label="Edit" disabled={!canEdit} onClick={() => setEditing(true)}>
            <Pencil />
          </IconButton>
        )}
        {children}
      </div>
    </div>
  );
}

/** "‹ 2/3 ›": the other versions of a message that was edited or tried again. */
export function Versions({ index, count, onStep }: { index: number; count: number; onStep: (dir: -1 | 1) => void }) {
  return (
    <span className="inline-flex items-center text-2xs text-muted-foreground">
      <IconButton label="Previous version" disabled={index === 0} onClick={() => onStep(-1)}>
        <ChevronLeft />
      </IconButton>
      <span className="tnum">
        {index + 1}/{count}
      </span>
      <IconButton label="Next version" disabled={index === count - 1} onClick={() => onStep(1)}>
        <ChevronRight />
      </IconButton>
    </span>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <IconButton
      label={copied ? "Copied" : label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="text-success" /> : <Copy />}
    </IconButton>
  );
}
