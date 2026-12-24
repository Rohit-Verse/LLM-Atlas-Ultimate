"use client";

/** The chats there were, in the menu. Loaded after the page, which may be about something else. */

import * as React from "react";
import { usePathname } from "next/navigation";
import { conversationIdFromPath, conversationPath } from "@/components/chat/use-conversation-url";
import { toast } from "@/components/ui/toast";
import { Recents, type Recent } from "@/components/workbench/recents";
import { useGo } from "@/components/workbench/use-go";
import { moveQueue } from "@/lib/chat/queue";
import { useAsksStore } from "@/lib/chat/session/asks";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import { useChatStore } from "@/lib/store/chat-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { keyFor, useWorkbench } from "@/lib/workbench/store";

/** A chat and everything that belongs to it. When it is the open one, a new chat takes its place. */
export async function deleteChat(id: string): Promise<void> {
  // The engine is only there where somebody has been in a chat. Without it nothing runs that could be stopped.
  if (id in useChatRunStore.getState().running || useChatRunStore.getState().side[id]?.settling) (await import("@/lib/chat/session/turns")).stop(id);
  moveQueue(id);
  useWorkbench.getState().forget(keyFor("chat", id));
  await useChatStore.getState().remove(id);
  toast("Chat deleted");
}

export const DELETE_NOTE = "and everything said and made in it will be removed.";

export function ChatRecents() {
  const { go } = useGo();
  const inChat = usePathname().startsWith("/chat");
  const address = conversationIdFromPath(usePathname());
  const conversations = useChatStore((s) => s.conversations);
  const hydrated = useChatStore((s) => s.hydrated);
  const activeId = useChatStore((s) => s.activeId);
  const running = useChatRunStore((s) => s.running);
  const side = useChatRunStore((s) => s.side);
  const waiting = useAsksStore((s) => s.waiting);
  const projects = useProjectsStore((s) => s.projects);

  React.useEffect(() => void useChatStore.getState().init(), []);

  const items = React.useMemo<Recent[]>(
    () =>
      conversations
        // One that is never saved has no place among those that are.
        .filter((c) => !c.temporary)
        .map((c) => ({
          id: c.id,
          title: c.title,
          href: conversationPath(c.id),
          updatedAt: c.updatedAt,
          pinned: c.pinned,
          busy: c.id in running || !!side[c.id]?.settling,
          note: waiting[c.id]?.length ? "Waiting for you" : projects.find((p) => p.id === c.projectId)?.name,
        })),
    [conversations, running, side, waiting, projects],
  );

  if (!hydrated) return null;
  return (
    <Recents
      items={items}
      activeId={inChat ? (activeId ?? address ?? null) : null}
      noun="chat"
      deleteNote={DELETE_NOTE}
      empty="Your chats will be listed here."
      onOpen={(id) => go(conversationPath(id))}
      onRename={(id, title) => void useChatStore.getState().rename(id, title)}
      onPin={(id) => void useChatStore.getState().togglePin(id)}
      onDelete={(id) => void deleteChat(id)}
    />
  );
}
