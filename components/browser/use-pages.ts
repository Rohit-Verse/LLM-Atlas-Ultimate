"use client";

import * as React from "react";
import {
  canGoBack,
  canGoForward,
  currentPage,
  displayAddress,
  goBack,
  goForward,
  pushPage,
  replacePage,
  startHistory,
  type BrowserHistory,
  type BrowserPage,
} from "@/lib/browser/address";
import { sendFrameHash } from "@/lib/chat/artifact-nav";

/** The screen a page is shown for. Its document stays the same, so one that adapts to its width adapts to this. */
export type ScreenSize = "full" | "tablet" | "phone";

/** Where somebody is among some pages. Whoever draws the bar around them decides what of it can be reached. */
export interface PageView {
  page: BrowserPage;
  /** What the page calls itself. */
  title: string;
  setTitle: (title: string) => void;
  go: (page: BrowserPage) => void;
  /** The same place, under the address it turned out to have. */
  replace: (page: BrowserPage) => void;
  /** It moved within itself. */
  moved: (hash: string) => void;
  /** Missing when there is nowhere to go. */
  back?: () => void;
  forward?: () => void;
  /** Counts up with every reload. */
  loads: number;
  reload: () => void;
  size: ScreenSize;
  setSize: (size: ScreenSize) => void;
  /** The frame of a project's page, for what has to be said to it. */
  frame: React.MutableRefObject<HTMLIFrameElement | null>;
}

export function usePages(start: BrowserPage): PageView {
  const [history, setHistory] = React.useState<BrowserHistory>(() => startHistory(start));
  const [title, setTitle] = React.useState("");
  const [loads, setLoads] = React.useState(0);
  const [size, setSize] = React.useState<ScreenSize>("full");
  const frame = React.useRef<HTMLIFrameElement | null>(null);

  // Somewhere else to start is a new session: the way here led through something that is no longer on screen.
  const startKey = displayAddress(start);
  React.useEffect(() => {
    setHistory(startHistory(start));
    setTitle("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);

  const go = React.useCallback((page: BrowserPage) => {
    setHistory((h) => pushPage(h, page));
    setTitle("");
  }, []);
  const replace = React.useCallback((page: BrowserPage) => setHistory((h) => replacePage(h, page)), []);
  const moved = React.useCallback(
    (hash: string) =>
      setHistory((h) => {
        const cur = currentPage(h);
        return cur.kind !== "project" || cur.hash === hash ? h : pushPage(h, { ...cur, hash });
      }),
    [],
  );
  const reload = React.useCallback(() => setLoads((n) => n + 1), []);

  const step = (next: BrowserHistory) => {
    const from = currentPage(history);
    const to = currentPage(next);
    // Within one page that keeps its place in its address, that is all that moves: building it again would lose what is in it.
    if (from.kind === "project" && to.kind === "project" && from.path === to.path && frame.current) sendFrameHash(frame.current, to.hash);
    setHistory(next);
  };

  return {
    page: currentPage(history),
    title,
    setTitle,
    go,
    replace,
    moved,
    back: canGoBack(history) ? () => step(goBack(history)) : undefined,
    forward: canGoForward(history) ? () => step(goForward(history)) : undefined,
    loads,
    reload,
    size,
    setSize,
    frame,
  };
}
