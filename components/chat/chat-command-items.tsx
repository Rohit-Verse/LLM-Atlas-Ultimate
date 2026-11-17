"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MessageSquare } from "lucide-react";
import { CommandGroup, CommandItem, CommandShortcut } from "@/components/ui/command";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { queryTerms, searchChats, type ChatSearchHit } from "@/lib/chat/search";
import { useChatStore } from "@/lib/store/chat-store";
import { timeAgo } from "@/lib/utils";

const RECENT = 5;

/** Values of full-text hits; the palette's filter always keeps these. */
export const CHAT_HIT_PREFIX = "chat-hit:";

/**
 * Conversations in ⌘K: the most recent ones while the box is empty, and a
 * full-text search of every conversation once something is typed.
 *
 * Loaded with `next/dynamic` from the palette, so a page that never opens ⌘K
 * never loads the chat store. The palette lives in the workspace layout, so the
 * list may not have been read yet; `init` reads it once and is a no-op after.
 *
 * Search results are ranked here rather than by cmdk — a match inside a reply
 * is not something cmdk's fuzzy score over the title would find. The palette's
 * filter keeps any item whose value starts with `CHAT_HIT_PREFIX`, so cmdk
 * counts the hits (force-mounting left "No results found." above them) while
 * the value stays stable for keyboard selection.
 */
export function ChatCommandItems({
  query,
  onSelect,
  onResults,
}: {
  query: string;
  onSelect: (run: () => void) => void;
  /** Hits have rendered; the palette makes sure something is selected. */
  onResults?: () => void;
}) {
  const router = useRouter();
  const conversations = useChatStore((s) => s.conversations);
  const hydrated = useChatStore((s) => s.hydrated);
  const [hits, setHits] = React.useState<ChatSearchHit[]>([]);
  const searching = queryTerms(query).length > 0;

  React.useEffect(() => {
    if (!hydrated) void useChatStore.getState().init();
  }, [hydrated]);

  React.useEffect(() => {
    if (!searching) {
      setHits([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      void searchChats(query, conversations, useChatStore.getState().loadMessages).then((h) => {
        if (alive) setHits(h.slice(0, 8));
      });
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query, searching, conversations]);

  React.useEffect(() => {
    if (hits.length) onResults?.();
  }, [hits, onResults]);

  const open = (id: string) => onSelect(() => router.push(conversationPath(id)));

  if (searching) {
    if (!hits.length) return null;
    return (
      <CommandGroup heading="Chats">
        {hits.map((h) => (
          <CommandItem
            key={h.conversationId}
            value={`${CHAT_HIT_PREFIX}${h.conversationId}`}
            onSelect={() => open(h.conversationId)}
          >
            <MessageSquare />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{h.title}</span>
              {h.snippet && (
                <span className="block truncate text-xs text-muted-foreground">{h.snippet}</span>
              )}
            </span>
            <CommandShortcut className="shrink-0">{timeAgo(h.updatedAt)}</CommandShortcut>
          </CommandItem>
        ))}
      </CommandGroup>
    );
  }

  const recent = conversations.filter((c) => !c.temporary).slice(0, RECENT);
  if (!recent.length) return null;
  return (
    <CommandGroup heading="Recent chats">
      {recent.map((c) => (
        <CommandItem key={c.id} value={`chat ${c.title}`} onSelect={() => open(c.id)}>
          <MessageSquare />
          <span className="truncate">{c.title}</span>
          <CommandShortcut className="shrink-0">{timeAgo(c.updatedAt)}</CommandShortcut>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
