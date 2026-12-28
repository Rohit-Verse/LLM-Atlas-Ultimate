"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { ChevronDown, Ellipsis, Folder, PanelLeft, Search, Settings, SquarePen, type LucideIcon } from "lucide-react";
import { AtlasMark, Wordmark } from "@/components/brand/logo";
import { MenuLink } from "@/components/nav/app-link";
import { IconButton } from "@/components/ui/icon-button";
import { AccountRow } from "@/components/workbench/account";
import { useGo } from "@/components/workbench/use-go";
import { MENU_MORE, MENU_PAGES, moduleOf, type ModuleDef } from "@/lib/modules";
import { PROJECTS_HREF } from "@/lib/projects/links";
import { usePanels } from "@/lib/store/panels-store";
import { useUIStore } from "@/lib/store/ui-store";
import { cn } from "@/lib/utils";
import { useActivity } from "@/components/workbench/use-activity";
import type { SurfaceId } from "@/lib/workbench/surfaces";

// Their stores are the heaviest part of the menu, and it is on every page.
const ChatRecents = dynamic(() => import("@/components/chat/recents").then((m) => m.ChatRecents), { ssr: false });
const CodeRecents = dynamic(() => import("@/components/code/recents").then((m) => m.CodeRecents), { ssr: false });

const ROW =
  "flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 lg:min-h-8";
const tone = (on: boolean) => (on ? "bg-surface-2 text-foreground" : "text-soft");

/** Chat or Code, whichever was looked at last. The rest of Atlas belongs to neither. */
export function useSide(): SurfaceId {
  const pathname = usePathname();
  const last = useUIStore((s) => s.side);
  const here = pathname.startsWith("/code") ? "code" : pathname.startsWith("/chat") ? "chat" : null;
  React.useEffect(() => {
    if (here) useUIStore.getState().setSide(here);
  }, [here]);
  return here ?? last;
}

/**
 * The one menu, on every page: Chat or Code, start something, find something,
 * the pages, what is at work, and what there was before.
 */
export function Menu() {
  const pathname = usePathname();
  const side = useSide();
  const { startNew } = useGo();
  const toggleNav = useUIStore((s) => s.toggleNav);
  const closeDrawer = useUIStore((s) => s.setMobileNavOpen);
  const search = useUIStore((s) => s.setCommandOpen);
  const openSettings = usePanels((s) => s.openSettings);
  const [more, setMore] = React.useState(false);
  const here = moduleOf(pathname)?.id;
  const inProjects = pathname.startsWith(PROJECTS_HREF);
  const open = more || MENU_MORE.some((m) => m.id === here);

  const page = (m: ModuleDef) => (
    <MenuLink key={m.id} href={m.href} aria-current={m.id === here ? "page" : undefined} className={cn(ROW, tone(m.id === here))}>
      <m.icon className="size-4 shrink-0" aria-hidden />
      {m.label}
    </MenuLink>
  );

  return (
    <nav aria-label="Atlas" className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 pl-4 pr-2">
        <MenuLink href="/" className="flex min-w-0 items-center gap-2 rounded-lg" aria-label="Atlas home">
          <AtlasMark size={22} />
          <Wordmark className="text-sm" />
        </MenuLink>
        <IconButton label="Hide menu" keys="Ctrl+B" className="ml-auto hidden lg:grid" onClick={toggleNav}>
          <PanelLeft />
        </IconButton>
      </div>

      <div role="group" aria-label="Chat or Code" className="mx-3 mb-2 grid shrink-0 grid-cols-2 gap-0.5 rounded-xl bg-surface-2 p-0.5">
        {(["chat", "code"] as const).map((s) => (
          <MenuLink
            key={s}
            href={`/${s}`}
            aria-current={here === s ? "page" : undefined}
            className={cn(
              "grid h-8 place-items-center rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
              s === side ? "bg-background font-medium text-foreground shadow-hairline" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {s === "chat" ? "Chat" : "Code"}
          </MenuLink>
        ))}
      </div>

      <div className="shrink-0 space-y-px px-2">
        <a
          href={`/${side}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            closeDrawer(false);
            startNew(side);
          }}
          className={cn(ROW, "font-medium text-foreground")}
        >
          <SquarePen className="size-4 shrink-0" aria-hidden />
          {side === "code" ? "New task" : "New chat"}
        </a>
        <RowButton
          icon={Search}
          keys="Ctrl K"
          onClick={() => {
            closeDrawer(false);
            search(true);
          }}
        >
          Search
        </RowButton>
        <MenuLink href={PROJECTS_HREF} aria-current={inProjects ? "page" : undefined} className={cn(ROW, tone(inProjects))}>
          <Folder className="size-4 shrink-0" aria-hidden />
          Projects
        </MenuLink>
      </div>

      <div className="mt-2.5 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="space-y-px">
          {MENU_PAGES.map(page)}
          <button type="button" aria-expanded={open} onClick={() => setMore(!open)} className={cn(ROW, tone(false))}>
            {open ? <ChevronDown className="size-4 shrink-0" aria-hidden /> : <Ellipsis className="size-4 shrink-0" aria-hidden />}
            {open ? "Less" : "More"}
          </button>
          {open && MENU_MORE.map(page)}
        </div>
        <WorkingNow />
        <div className="pt-2">{side === "code" ? <CodeRecents /> : <ChatRecents />}</div>
      </div>

      <div className="flex shrink-0 items-center gap-1 border-t border-border p-2">
        <AccountRow className={cn(ROW, tone(false), "min-w-0 flex-1")} />
        <IconButton
          label="Settings"
          side="top"
          onClick={() => {
            closeDrawer(false);
            openSettings();
          }}
        >
          <Settings />
        </IconButton>
      </div>
    </nav>
  );
}

function RowButton({ icon: Icon, children, onClick, on = false, keys }: { icon: LucideIcon; children: React.ReactNode; onClick: () => void; on?: boolean; keys?: string }) {
  return (
    <button type="button" onClick={onClick} aria-current={on ? "page" : undefined} className={cn(ROW, tone(on))}>
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">{children}</span>
      {keys && <kbd className="hidden font-sans text-2xs text-faint lg:inline">{keys}</kbd>}
    </button>
  );
}

/** What goes on somewhere in Atlas, and what waits for an answer. */
function WorkingNow() {
  const { go } = useGo();
  const pathname = usePathname();
  // What is on screen says so itself.
  const at = useActivity().filter((a) => a.waiting || a.href.split("?")[0] !== pathname);
  if (!at.length) return null;
  return (
    <section aria-label="Working now" className="space-y-px pt-3">
      <h2 className="px-2.5 pb-1 text-2xs font-medium text-faint">Working now</h2>
      {at.map((a) => (
        <a
          key={a.id}
          href={a.href}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            useUIStore.getState().setMobileNavOpen(false);
            go(a.href);
          }}
          className={cn(ROW, tone(false), "py-1.5")}
        >
          <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
            <span className={cn("size-2 rounded-full bg-action", !a.waiting && "animate-pulse-dot")} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-foreground">{a.title}</span>
            <span className={cn("block truncate text-2xs", a.waiting ? "text-action" : "text-muted-foreground")}>{a.note}</span>
          </span>
        </a>
      ))}
    </section>
  );
}
