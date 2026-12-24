"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { useChatStore } from "@/lib/store/chat-store";

/** `/chat/<id>` → `<id>`; anything else → undefined. */
export function conversationIdFromPath(pathname: string | null): string | undefined {
  const m = pathname?.match(/^\/chat\/([^/?#]+)\/?$/);
  return m ? decodeURIComponent(m[1]) : undefined;
}

export function conversationPath(id: string | null | undefined): string {
  return id ? `/chat/${encodeURIComponent(id)}` : "/chat";
}

/**
 * Keep the address bar and the open conversation in step.
 *
 * A conversation now has a URL, so it can be bookmarked, reopened after a
 * reload, and reached with Back and Forward. The chat component lives in the
 * route's layout, so changing the URL never remounts it — a reply still
 * streaming keeps streaming.
 *
 * The URL is written with the History API rather than the router: the page
 * under the layout renders nothing, so a router navigation would be a server
 * round trip for no content.
 */
export function useConversationUrl(open: (id: string) => void) {
  const pathname = usePathname();
  const urlId = conversationIdFromPath(pathname);
  const activeId = useChatStore((s) => s.activeId);
  const hydrated = useChatStore((s) => s.hydrated);
  const openRef = React.useRef(open);
  openRef.current = open;

  // URL → conversation: a link, a reload, Back or Forward.
  React.useEffect(() => {
    if (!hydrated) return;
    const { activeId: current, conversations } = useChatStore.getState();
    if (urlId) {
      if (urlId === current) return;
      if (!conversations.some((c) => c.id === urlId)) {
        // Deleted, or from another browser: say nothing and start fresh.
        window.history.replaceState(null, "", conversationPath(current));
        return;
      }
      openRef.current(urlId);
    } else if (current) {
      // Plain `/chat` while a conversation is open (the sidebar link): keep it,
      // and give it its address.
      window.history.replaceState(null, "", conversationPath(current) + window.location.search);
    }
  }, [urlId, hydrated]);

  // Conversation → URL: switching, starting a new chat, the first send.
  React.useEffect(() => {
    if (!hydrated) return;
    // Read fresh: the effect above may have just opened the URL's conversation
    // in this same commit, and the captured `activeId` would undo it.
    const target = conversationPath(useChatStore.getState().activeId);
    if (window.location.pathname === target) return;
    // An empty chat is no place to come back to: it would show this one again,
    // and Back would be stuck here. It leads to where the person came from.
    if (window.location.pathname === "/chat") window.history.replaceState(null, "", target);
    else window.history.pushState(null, "", target);
  }, [activeId, hydrated]);

  // The tab says which conversation it is. Re-applied on every address change
  // too: the router writes the route's own metadata title when it navigates.
  const title = useChatStore((s) => s.conversations.find((c) => c.id === s.activeId)?.title);
  React.useEffect(() => {
    const apply = () => {
      document.title = title ? `${title} · LLM Atlas` : "Chat · LLM Atlas";
    };
    apply();
    // Again after the router has written the route's metadata title, which on
    // a router navigation (⌘K, a link) lands after this effect.
    const t = setTimeout(apply, 100);
    return () => clearTimeout(t);
  }, [title, pathname]);
}
