"use client";

/**
 * The browser: a bar with an address, and the page. The same in Chat, in Code
 * and in a window of its own.
 *
 * Tabs show from the second one on. What is needed now and then is in one menu,
 * so that the bar stays an address and a few buttons.
 */

import * as React from "react";
import { ArrowLeft, ArrowRight, Check, Expand, ExternalLink, FileCode2, Globe, Laptop, MoreHorizontal, MousePointerClick, Plus, RotateCw, Search, Server, SquareTerminal, X } from "lucide-react";
import { PageConsole, PickHint } from "@/components/browser/console";
import { Pages, type PagesProps } from "@/components/browser/pages";
import { SizeMenu } from "@/components/browser/size-menu";
import { usePages } from "@/components/browser/use-pages";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { atServer, displayAddress, isLocalUrl, NEW_TAB, parseAddress, type BrowserPage } from "@/lib/browser/address";
import { uuid } from "@/lib/chat/types";
import { useComputer } from "@/lib/computer/store";
import { usePanels } from "@/lib/store/panels-store";
import { ofLogs, ofThing, type PointedAt } from "@/lib/workbench/context";
import { cn } from "@/lib/utils";

export interface AtlasBrowserProps extends Omit<PagesProps, "view"> {
  /** The project's own page to begin with, or an address. */
  start: BrowserPage;
  /** It has a tab to itself, and may take the whole screen. */
  alone?: boolean;
  /** Something of a page was pointed at, for the message. Without it nothing can be. */
  onPoint?: (what: PointedAt) => void;
  /** Makes a server on the person's computer ready to be shown. False when there is none. */
  onPort?: (port: number) => Promise<boolean>;
  className?: string;
}

interface Tab {
  id: number;
  start: BrowserPage;
  title: string;
}
const MOST_TABS = 12;

export function AtlasBrowser({ start, className, ...rest }: AtlasBrowserProps) {
  const [tabs, setTabs] = React.useState<Tab[]>([{ id: 0, start, title: "" }]);
  const [active, setActive] = React.useState(0);
  const next = React.useRef(1);
  // The first tab is the project's: where that begins somewhere else, so does it.
  const at = displayAddress(start);
  React.useEffect(() => {
    setTabs((all) => all.map((t) => (t.id === 0 ? { ...t, start } : t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);

  const add = () => {
    const id = next.current++;
    setTabs((all) => [...all, { id, start: NEW_TAB, title: "" }]);
    setActive(id);
  };
  const close = (id: number) => {
    const i = tabs.findIndex((t) => t.id === id);
    if (tabs.length < 2 || i < 0) return;
    if (id === active) setActive((tabs[i + 1] ?? tabs[i - 1]).id);
    setTabs((all) => all.filter((t) => t.id !== id));
  };
  const name = React.useCallback((id: number, title: string) => setTabs((all) => (all.some((t) => t.id === id && t.title !== title) ? all.map((t) => (t.id === id ? { ...t, title } : t)) : all)), []);

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-background", className)}>
      {tabs.length > 1 && (
        <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-border px-1.5">
          <div role="tablist" aria-label="Pages" className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto">
            {tabs.map((t) => (
              <div key={t.id} className={cn("flex h-7 min-w-0 max-w-44 shrink-0 items-center rounded-lg text-xs transition-colors", t.id === active ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={t.id === active}
                  onClick={() => setActive(t.id)}
                  onAuxClick={(e) => e.button === 1 && close(t.id)}
                  className="h-full min-w-0 truncate rounded-lg pl-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  {t.title || "New tab"}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${t.title || "this tab"}`}
                  onClick={() => close(t.id)}
                  className="mx-1 grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-surface-3 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
          <IconButton label="New tab" onClick={add} disabled={tabs.length >= MOST_TABS} className="size-7 shrink-0">
            <Plus />
          </IconButton>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) => (
          // Out of sight and not taken away: a page keeps what was typed into it.
          <div key={t.id} className={cn("absolute inset-0", t.id !== active && "invisible")}>
            <BrowserTab start={t.start} onNewTab={add} onTitle={(title) => name(t.id, title)} {...rest} />
          </div>
        ))}
      </div>
    </div>
  );
}

function BrowserTab({ start, alone = false, onPoint, onPort, onNewTab, onTitle, ...pages }: Omit<AtlasBrowserProps, "className"> & { onNewTab: () => void; onTitle: (title: string) => void }) {
  const view = usePages(start, onPoint && ((thing, at) => onPoint(ofThing(uuid(), thing, at))));
  const { page } = view;
  const [log, setLog] = React.useState(false);
  const screen = React.useRef<HTMLDivElement>(null);
  const paths = React.useMemo(() => (pages.project ? [...pages.project.files.keys()] : []), [pages.project]);
  const ports = React.useMemo(() => (pages.servers ?? []).map((s) => s.port), [pages.servers]);

  const address = displayAddress(page);
  const tell = React.useRef(onTitle);
  tell.current = onTitle;
  React.useEffect(() => tell.current(view.title || address), [view.title, address]);

  // As in any browser, while the keys go to the bar.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const does = e.altKey && e.key === "ArrowLeft" ? view.back : e.altKey && e.key === "ArrowRight" ? view.forward : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r" ? view.reload : e.key === "Escape" && view.picking ? () => view.setPicking(false) : null;
    if (!does) return;
    e.preventDefault();
    does();
  };

  const canChrome = useComputer((s) => !!s.info?.chrome);
  const inChrome = useComputer((s) => s.useChrome);
  const server = page.kind === "server" ? pages.servers?.find((s) => s.port === page.port) : undefined;
  const outside = page.kind === "web" ? page.url : server && page.kind === "server" ? new URL(page.path, server.url).toString() : page.kind === "search" && page.query ? `https://duckduckgo.com/?q=${encodeURIComponent(page.query)}` : null;
  /** Atlas can look into this page, so it can be pointed into and has a console. */
  const ours = page.kind === "project" || !!server;
  const errors = view.logs.filter((l) => l.kind === "error").length;

  return (
    <div onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-0.5 border-b border-border px-1.5">
        <IconButton label="Back" keys="Alt+←" disabled={!view.back} onClick={view.back}>
          <ArrowLeft />
        </IconButton>
        <IconButton label="Forward" keys="Alt+→" disabled={!view.forward} onClick={view.forward} className="max-sm:hidden">
          <ArrowRight />
        </IconButton>
        <IconButton label="Reload" onClick={view.reload}>
          <RotateCw />
        </IconButton>
        <AddressBar page={page} title={view.title} onGo={(text) => {
          const to = parseAddress(text, paths);
          if (!to) return;
          const port = to.kind === "web" && isLocalUrl(to.url) ? Number(new URL(to.url).port || 80) : 0;
          if (!port || !onPort || ports.includes(port)) view.go(atServer(to, ports));
          else void onPort(port).then((there) => view.go(there ? atServer(to, [port]) : to));
        }} />
        {ours && errors > 0 && !log && (
          <button
            type="button"
            onClick={() => setLog(true)}
            className="tnum h-8 shrink-0 rounded-lg px-2 text-xs font-medium text-danger transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            {errors} {errors === 1 ? "error" : "errors"}
          </button>
        )}
        {ours && onPoint && (
          <IconButton label={view.picking ? "Stop pointing" : "Point at something"} on={view.picking || undefined} onClick={() => view.setPicking(!view.picking)}>
            <MousePointerClick />
          </IconButton>
        )}
        <SizeMenu size={view.size} onSize={view.setSize} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <span>
              <IconButton label="More">
                <MoreHorizontal />
              </IconButton>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={onNewTab}>
              <Plus /> New tab
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!ours} onSelect={() => setLog((o) => !o)}>
              <SquareTerminal /> {log ? "Close the console" : "Console"}
            </DropdownMenuItem>
            {outside && (
              <DropdownMenuItem onSelect={() => window.open(outside, "_blank", "noopener,noreferrer")}>
                <ExternalLink /> Open in your browser
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => (canChrome ? useComputer.getState().setUseChrome(!inChrome) : usePanels.getState().openSettings("computer"))}>
              {inChrome ? <Check /> : <Laptop />} {inChrome ? "Atlas uses Chrome" : "Let Atlas use Chrome"}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void screen.current?.requestFullscreen?.().catch(() => {})}>
              <Expand /> Fill the screen
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {view.picking && <PickHint />}
      <div ref={screen} className="min-h-0 flex-1 bg-background">
        <Pages view={view} alone={alone} {...pages} />
      </div>
      {log && ours && <PageConsole logs={view.logs} onClear={view.clearLogs} onClose={() => setLog(false)} onAdd={onPoint && (() => onPoint(ofLogs(uuid(), view.logs, address)))} />}
    </div>
  );
}

function AddressBar({ page, title, onGo }: { page: BrowserPage; title: string; onGo: (text: string) => void }) {
  const shown = displayAddress(page);
  const [text, setText] = React.useState(shown);
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);

  const Icon = page.kind === "project" ? FileCode2 : page.kind === "server" ? Server : page.kind === "search" ? Search : Globe;
  return (
    <form
      className="mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 transition-colors focus-within:border-border-strong"
      onSubmit={(e) => {
        e.preventDefault();
        onGo(text);
        e.currentTarget.querySelector("input")?.blur();
      }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setText(shown);
          e.currentTarget.blur();
        }}
        title={title || shown}
        aria-label="Address"
        spellCheck={false}
        autoComplete="off"
        placeholder="Search, or type an address"
        className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
    </form>
  );
}
