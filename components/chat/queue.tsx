"use client";

/** Messages typed while Atlas was still answering, in the order they will go out. */

import * as React from "react";
import { ArrowUp, Clock, Pencil, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { dequeue, useQueueStore, type QueuedMessage } from "@/lib/chat/queue";

export function Queue({
  chat,
  offline,
  onSendNow,
  onEdit,
}: {
  chat: string;
  offline: boolean;
  onSendNow: (id: string) => void;
  /** Back into the message box. It has left the line already. */
  onEdit: (message: QueuedMessage) => void;
}) {
  const line = useQueueStore((s) => s.lines[chat]);
  if (!line) return null;
  const when = offline ? "Sends when you are back online" : line.held ? "Not sent yet" : "Sends when this is done";
  return (
    <ul aria-label="Messages waiting to be sent" className="mb-2 divide-y divide-border rounded-xl border border-border bg-surface">
      {line.items.map((m) => (
        <li key={m.id} className="flex min-h-11 items-center gap-2.5 py-1 pl-3 pr-1.5 text-sm">
          <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-foreground/90">{m.text.trim() || m.attachments.map((a) => a.name).join(", ")}</span>
            <span className="block text-xs text-muted-foreground">{when}</span>
          </span>
          {!offline && (
            <IconButton label="Send now" side="top" onClick={() => onSendNow(m.id)}>
              <ArrowUp />
            </IconButton>
          )}
          <IconButton
            label="Edit"
            side="top"
            onClick={() => {
              const back = dequeue(chat, m.id);
              if (back) onEdit(back);
            }}
          >
            <Pencil />
          </IconButton>
          <IconButton label="Remove" side="top" onClick={() => dequeue(chat, m.id)}>
            <X />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}
