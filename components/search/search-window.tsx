"use client";

/** One search for all of Atlas: what was said and made, the models, the pages, the stories. Or ask Atlas. */

import * as React from "react";
import { BookText, Cpu, Folder, MessageSquare, Newspaper, Search, Sparkles, SquareTerminal, type LucideIcon } from "lucide-react";
import { conversationPath } from "@/components/chat/use-conversation-url";
import { SECTIONS } from "@/components/settings/settings-window";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useGo } from "@/components/workbench/use-go";
import { allModels, byStrength, scoreLabel, NOT_RATED } from "@/lib/catalog";
import { searchChats, type ChatSearchHit } from "@/lib/chat/search";
import { leaveFor } from "@/lib/code/leaving";
import { taskHref } from "@/lib/code/links";
import { projectPageHref } from "@/lib/projects/links";
import { useProjects } from "@/lib/projects/use-projects";
import { useCatalogSnapshot } from "@/lib/hooks/use-catalog-snapshot";
import { MENU_MORE, MENU_PAGES } from "@/lib/modules";
import { loadNews } from "@/lib/news/client-corpus";
import type { NewsArticle } from "@/lib/news/types";
import { best, type Found } from "@/lib/search/rank";
import { useChatStore } from "@/lib/store/chat-store";
import { allTasks, useCodeIndex } from "@/lib/store/code-index-store";
import { usePanels } from "@/lib/store/panels-store";
import { latest, usePromptStore } from "@/lib/store/prompt-store";
import { useUIStore } from "@/lib/store/ui-store";
import { cn, timeAgo } from "@/lib/utils";

interface Hit extends Found {
  icon: LucideIcon;
  /** Under the title. */
  under?: string;
  run: () => void;
}
interface Group {
  title: string;
  hits: Hit[];
}

/** Of each kind. More would bury the kinds below it. */
const MOST = 5;

export function SearchWindow() {
  const open = useUIStore((s) => s.commandOpen);
  const setOpen = useUIStore((s) => s.setCommandOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose className="top-[12dvh] flex max-h-[70dvh] max-w-[38.75rem] translate-y-0 flex-col gap-0 overflow-hidden p-0 max-sm:top-0 max-sm:max-h-dvh">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Chats, tasks, projects, models, pages, stories and prompts</DialogDescription>
        <Body close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Body({ close }: { close: () => void }) {
  const [query, setQuery] = React.useState("");
  const [at, setAt] = React.useState(0);
  const groups = useGroups(query.trim());
  const { startNew } = useGo();
  const id = React.useId();

  const asked = query.trim();
  const flat: Hit[] = groups.flatMap((g) => g.hits);
  if (asked) flat.unshift({ id: "ask", title: `Ask Atlas “${asked}”`, icon: Sparkles, run: () => startNew("chat", asked) });
  const now = Math.min(at, Math.max(0, flat.length - 1));

  const choose = (h: Hit | undefined) => {
    if (!h) return;
    close();
    h.run();
  };

  const list = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [now, groups]);

  const row = (h: Hit) => {
    const i = flat.indexOf(h);
    const on = i === now;
    return (
      <div
        key={h.id}
        id={`${id}-${i}`}
        role="option"
        aria-selected={on}
        // The pointer moving, not the list moving under it.
        onPointerMove={() => i !== now && setAt(i)}
        onClick={() => choose(h)}
        className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm", on && "bg-surface-2")}
      >
        <h.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{h.title}</span>
          {h.under && <span className="block truncate text-xs text-muted-foreground">{h.under}</span>}
        </span>
        {h.note && <span className="tnum shrink-0 text-xs text-muted-foreground">{h.note}</span>}
      </div>
    );
  };

  return (
    <>
      <div className="flex h-13 shrink-0 items-center gap-3 border-b border-border px-4 py-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={flat.length ? `${id}-${now}` : undefined}
          aria-label="Search"
          value={query}
          placeholder="Search chats, tasks, projects, models and pages"
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (step && flat.length) {
              e.preventDefault();
              setAt((now + step + flat.length) % flat.length);
            } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              choose(flat[now]);
            }
          }}
          className="h-7 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-faint"
        />
        <kbd className="text-2xs text-faint max-sm:hidden">Esc</kbd>
      </div>
      <div ref={list} id={`${id}-list`} role="listbox" aria-label="Found" className="min-h-0 overflow-y-auto p-1.5">
        {asked && row(flat[0])}
        {groups.map((g) => (
          <div key={g.title} role="group" aria-label={g.title}>
            <div className="px-3 pb-1 pt-2.5 text-2xs font-medium text-faint">{g.title}</div>
            {g.hits.map(row)}
          </div>
        ))}
        {!asked && !flat.length && <p className="px-3 py-5 text-sm text-muted-foreground">Type a name, a word you remember from a chat, or a question.</p>}
      </div>
    </>
  );
}

/** While nothing is typed: what was worked on last. Then everything that fits. */
function useGroups(query: string): Group[] {
  const { go } = useGo();
  const chats = useChatStore((s) => s.conversations);
  const prompts = usePromptStore((s) => s.prompts);
  const code = useCodeIndex((s) => s.projects);
  const { projects: whole } = useProjects();
  const snapshot = useCatalogSnapshot();
  const [news, setNews] = React.useState<readonly NewsArticle[]>([]);
  const said = useSaid(query);

  React.useEffect(() => {
    void useChatStore.getState().init();
    void useCodeIndex.getState().load();
    void loadNews().then((n) => n && setNews(n.articles));
  }, []);

  return React.useMemo(() => {
    const chat = (id: string, title: string, updatedAt: number, under?: string): Hit => ({
      id: `chat:${id}`,
      title,
      under,
      note: timeAgo(updatedAt),
      icon: MessageSquare,
      run: () => go(conversationPath(id)),
    });
    const saved = chats.filter((c) => !c.temporary);
    const tasks: Hit[] = allTasks(code ?? []).map((t) => ({
      id: `task:${t.id}`,
      title: t.name,
      also: t.project.name,
      note: t.project.name,
      icon: SquareTerminal,
      run: () => leaveFor(() => go(taskHref(t.projectId, t.id)), { projectId: t.projectId, taskId: t.id }),
    }));
    const projects: Hit[] = whole.map((p) => ({ id: `project:${p.id}`, title: p.name, icon: Folder, run: () => go(projectPageHref(p.id)) }));

    if (!query) {
      return [
        { title: "Chats", hits: saved.slice(0, MOST).map((c) => chat(c.id, c.title, c.updatedAt)) },
        { title: "Coding tasks", hits: tasks.slice(0, 4) },
        { title: "Projects", hits: projects.slice(0, 4) },
      ].filter((g) => g.hits.length);
    }

    // Until the search through every message is back, the titles stand in for it.
    const talked = said
      ? said.slice(0, MOST).map((h) => chat(h.conversationId, h.title, h.updatedAt, h.snippet))
      : best(query, saved.map((c) => chat(c.id, c.title, c.updatedAt)), MOST);
    const pages: Hit[] = [
      ...[...MENU_PAGES, ...MENU_MORE].map((m) => ({ id: `page:${m.id}`, title: m.label, also: `${m.name} ${m.tagline}`, icon: m.icon, run: () => go(m.href) })),
      ...SECTIONS.map((s) => ({ id: `settings:${s.id}`, title: s.label, also: "settings", note: "Settings", icon: s.icon, run: () => usePanels.getState().openSettings(s.id) })),
    ];
    const models: Hit[] = [...allModels()].sort(byStrength).map((m) => {
      const rated = scoreLabel(m);
      return { id: `model:${m.id}`, title: m.name, also: m.provider, note: rated === NOT_RATED ? undefined : `Score ${rated}`, icon: Cpu, run: () => go(`/models/${encodeURIComponent(m.id)}`) };
    });
    const stories: Hit[] = news.map((n) => ({ id: `story:${n.id}`, title: n.title, also: n.sourceName, note: timeAgo(Date.parse(n.publishedAt)), icon: Newspaper, run: () => go(`/news/${n.id}`) }));
    const kept: Hit[] = prompts.map((p) => ({
      id: `prompt:${p.id}`,
      title: p.title,
      also: p.tags.join(" "),
      under: latest(p).body.split("\n")[0],
      icon: BookText,
      run: () => go("/prompt"),
    }));

    return [
      { title: "Chats", hits: talked },
      { title: "Coding tasks", hits: best(query, tasks, MOST) },
      { title: "Projects", hits: best(query, projects, MOST) },
      { title: "Pages", hits: best(query, pages, MOST) },
      { title: "Models", hits: best(query, models, MOST) },
      { title: "News", hits: best(query, stories, MOST) },
      { title: "Prompts", hits: best(query, kept, MOST) },
    ].filter((g) => g.hits.length);
    // `snapshot`: the models are read from it, out of React's sight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, said, chats, prompts, code, whole, news, snapshot, go]);
}

/** What was said in every chat, not only the titles. Null until it is known. */
function useSaid(query: string): ChatSearchHit[] | null {
  const chats = useChatStore((s) => s.conversations);
  const [found, setFound] = React.useState<{ query: string; hits: ChatSearchHit[] } | null>(null);
  React.useEffect(() => {
    if (query.length < 2) return;
    let current = true;
    const t = setTimeout(() => {
      void searchChats(query, chats, useChatStore.getState().loadMessages).then((hits) => current && setFound({ query, hits }));
    }, 120);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [query, chats]);
  return found?.query === query ? found.hits : null;
}
