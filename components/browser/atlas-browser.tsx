"use client";

/** The browser: a bar with an address, and the page. */

import * as React from "react";
import { ArrowLeft, ArrowRight, Expand, ExternalLink, FileCode2, Globe, RotateCw, Search } from "lucide-react";
import { Pages, type PagesProps } from "@/components/browser/pages";
import { SizeMenu } from "@/components/browser/size-menu";
import { usePages } from "@/components/browser/use-pages";
import { IconButton } from "@/components/ui/icon-button";
import { displayAddress, parseAddress, type BrowserPage } from "@/lib/browser/address";
import { cn } from "@/lib/utils";

export interface AtlasBrowserProps extends Omit<PagesProps, "view"> {
  /** The project's own page to begin with, or an address. */
  start: BrowserPage;
  /** It has a tab to itself, and may take the whole screen. */
  alone?: boolean;
  className?: string;
}

export function AtlasBrowser({ start, alone = false, className, ...pages }: AtlasBrowserProps) {
  const view = usePages(start);
  const { page } = view;
  const screen = React.useRef<HTMLDivElement>(null);
  const paths = React.useMemo(() => (pages.project ? [...pages.project.files.keys()] : []), [pages.project]);

  // As in any browser, while the keys go to the bar.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const does = e.altKey && e.key === "ArrowLeft" ? view.back : e.altKey && e.key === "ArrowRight" ? view.forward : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r" ? view.reload : null;
    if (!does) return;
    e.preventDefault();
    does();
  };

  const outside = page.kind === "web" ? page.url : page.kind === "search" && page.query ? `https://duckduckgo.com/?q=${encodeURIComponent(page.query)}` : null;

  return (
    <div onKeyDown={onKeyDown} className={cn("flex h-full min-h-0 flex-col bg-background", className)}>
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
        <AddressBar page={page} title={view.title} projectPaths={paths} onGo={view.go} />
        <SizeMenu size={view.size} onSize={view.setSize} />
        {outside && (
          <IconButton label="Open in a new tab" onClick={() => window.open(outside, "_blank", "noopener,noreferrer")}>
            <ExternalLink />
          </IconButton>
        )}
        {alone && (
          <IconButton label="Fill the screen" onClick={() => void screen.current?.requestFullscreen?.().catch(() => {})}>
            <Expand />
          </IconButton>
        )}
      </div>
      <div ref={screen} className="min-h-0 flex-1 bg-background">
        <Pages view={view} alone={alone} {...pages} />
      </div>
    </div>
  );
}

function AddressBar({ page, title, projectPaths, onGo }: { page: BrowserPage; title: string; projectPaths: string[]; onGo: (page: BrowserPage) => void }) {
  const shown = displayAddress(page);
  const [text, setText] = React.useState(shown);
  const [focused, setFocused] = React.useState(false);
  React.useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);

  const Icon = page.kind === "project" ? FileCode2 : page.kind === "search" ? Search : Globe;
  return (
    <form
      className="mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 transition-colors focus-within:border-border-strong"
      onSubmit={(e) => {
        e.preventDefault();
        const next = parseAddress(text, projectPaths);
        if (next) onGo(next);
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
