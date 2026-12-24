"use client";

/** The list beside Chat: start one, find one, and what Atlas can be given. */

import * as React from "react";
import { Blocks, Brain, FolderGit2, Github, Package, Search, Settings2, SlidersHorizontal, Sparkles } from "lucide-react";
import type { ChatDialog } from "@/components/chat/chat-dialogs";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { Recents, type Recent } from "@/components/workbench/recents";
import { SearchField } from "@/components/workbench/search-field";
import { NavMenu, NavRow, SideNav } from "@/components/workbench/side-nav";
import { moveQueue } from "@/lib/chat/queue";
import { queryTerms, searchChats, type ChatSearchHit } from "@/lib/chat/search";
import { useAsksStore } from "@/lib/chat/session/asks";
import { useChatRunStore } from "@/lib/chat/session/run-store";
import { stop } from "@/lib/chat/session/turns";
import { useChatStore } from "@/lib/store/chat-store";
import { useProjectsStore } from "@/lib/store/projects-store";
import { keyFor, useWorkbench } from "@/lib/workbench/store";

/** A chat and everything that belongs to it. When it is the open one, a new chat takes its place. */
export async function deleteChat(id: string): Promise<void> {
  stop(id);
  moveQueue(id);
  useWorkbench.getState().forget(keyFor("chat", id));
  await useChatStore.getState().remove(id);
  toast("Chat deleted");
}

export const DELETE_NOTE = "and everything said and made in it will be removed.";

const CUSTOMIZE: { id: ChatDialog; label: string; icon: typeof Brain }[] = [
  { id: "skills", label: "Skills", icon: Sparkles },
  { id: "connectors", label: "Connectors", icon: Blocks },
  { id: "plugins", label: "Plugins", icon: Package },
  { id: "github", label: "GitHub", icon: Github },
];

export function ChatNav({ onNew, onOpen, onDialog }: { onNew: () => void; onOpen: (id: string) => void; onDialog: (d: ChatDialog) => void }) {
  const conversations = useChatStore((s) => s.conversations);
  const hydrated = useChatStore((s) => s.hydrated);
  const activeId = useChatStore((s) => s.activeId);
  const running = useChatRunStore((s) => s.running);
  const side = useChatRunStore((s) => s.side);
  const waiting = useAsksStore((s) => s.waiting);
  const projects = useProjectsStore((s) => s.projects);
  const [query, setQuery] = React.useState<string | null>(null);
  const terms = React.useMemo(() => queryTerms(query ?? ""), [query]);
  const hits = useHits(query ?? "", terms);

  const items = React.useMemo<Recent[]>(() => {
    // One that is never saved has no place among those that are.
    const saved = conversations.filter((c) => !c.temporary);
    const typed = query?.trim().toLowerCase();
    // Until the first search has come back, what the titles say stands in for it.
    const found = !typed ? saved : hits ? hits.flatMap((h) => saved.find((c) => c.id === h.conversationId) ?? []) : saved.filter((c) => c.title.toLowerCase().includes(typed));
    return found.map((c) => {
      const said = typed && hits?.find((h) => h.conversationId === c.id)?.snippet;
      return {
        id: c.id,
        title: c.title,
        href: conversationPath(c.id),
        updatedAt: c.updatedAt,
        pinned: c.pinned,
        busy: c.id in running || !!side[c.id]?.settling,
        note: waiting[c.id]?.length ? "Waiting for you" : said ? <Marked text={said} terms={terms} /> : projects.find((p) => p.id === c.projectId)?.name,
      };
    });
  }, [conversations, query, hits, terms, running, side, waiting, projects]);

  return (
    <SideNav
      surface="chat"
      newLabel="New chat"
      newHref="/chat"
      onNew={onNew}
      links={
        <>
          <NavRow icon={Search} onClick={() => setQuery((v) => (v === null ? "" : null))} on={query !== null}>
            Search
          </NavRow>
          <NavRow icon={FolderGit2} onClick={() => onDialog("projects")}>
            Projects
          </NavRow>
          <NavMenu icon={SlidersHorizontal} label="Customize">
            {CUSTOMIZE.map((c) => (
              <DropdownMenuItem key={c.id} onSelect={() => onDialog(c.id)}>
                <c.icon /> {c.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onDialog("memory")}>
              <Brain /> Memory
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onDialog("settings")}>
              <Settings2 /> Chat settings
            </DropdownMenuItem>
          </NavMenu>
        </>
      }
    >
      {query !== null && <SearchField value={query} onChange={setQuery} onClose={() => setQuery(null)} label="Search chats" />}
      {hydrated && (
        <Recents
          items={items}
          activeId={activeId}
          noun="chat"
          deleteNote={DELETE_NOTE}
          flat={!!query?.trim()}
          empty={query?.trim() ? "Nothing said in a chat matches that." : "Your chats will be listed here."}
          onOpen={onOpen}
          onRename={(id, title) => void useChatStore.getState().rename(id, title)}
          onPin={(id) => void useChatStore.getState().togglePin(id)}
          onDelete={(id) => void deleteChat(id)}
        />
      )}
    </SideNav>
  );
}

/** What was said in every chat, not only the titles. Null until it is known. */
function useHits(query: string, terms: string[]): ChatSearchHit[] | null {
  const conversations = useChatStore((s) => s.conversations);
  const [hits, setHits] = React.useState<ChatSearchHit[] | null>(null);
  React.useEffect(() => {
    if (!terms.length) return setHits(null);
    let current = true;
    const t = setTimeout(() => {
      const { loadMessages } = useChatStore.getState();
      void searchChats(query, conversations, loadMessages).then((h) => current && setHits(h));
    }, 150);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [query, terms, conversations]);
  return hits;
}

/** Text with the words that were looked for standing out. */
function Marked({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"));
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <mark key={i} className="bg-transparent font-medium text-foreground">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}
