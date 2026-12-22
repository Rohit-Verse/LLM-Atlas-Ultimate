"use client";

import * as React from "react";
import { BookmarkPlus, X } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { useChatStore } from "@/lib/store/chat-store";
import { useMemoryStore } from "@/lib/store/memory-store";

/**
 * Facts the model thinks are worth remembering, offered under the reply.
 *
 * Nothing is remembered until Save. A dismissed or saved fact leaves the list,
 * and the change is written to the message, so a reload does not offer it again.
 */
export function MemoryProposals({ messageId, facts }: { messageId: string; facts: string[] }) {
  const settle = (fact: string) => {
    const store = useChatStore.getState();
    const rest = facts.filter((f) => f !== fact);
    store.patchMessage(messageId, { memoryProposals: rest.length ? rest : undefined });
    void store.persistMessage(messageId);
  };

  return (
    <ul className="mt-2 space-y-1" aria-label="Suggested memories">
      {facts.map((fact) => (
        <li
          key={fact}
          className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/40 px-2.5 py-1.5 text-xs"
        >
          <BookmarkPlus className="size-3.5 shrink-0 text-action" aria-hidden />
          <span className="min-w-0 flex-1 text-muted-foreground">
            Remember: <span className="text-foreground">{fact}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              useMemoryStore.getState().add(fact, "auto");
              settle(fact);
              toast("Saved to memory");
            }}
            className="shrink-0 rounded-md px-2 py-0.5 font-medium text-foreground transition-colors hover:text-action"
          >
            Save
          </button>
          <button
            type="button"
            aria-label={`Don't remember: ${fact}`}
            onClick={() => settle(fact)}
            className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
