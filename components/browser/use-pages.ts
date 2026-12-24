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
import { lineTo, type PageLine } from "@/lib/browser/bridge/host";
import type { LogLine, PickedThing } from "@/lib/browser/bridge/protocol";
import { sendFrameHash } from "@/lib/chat/artifact-nav";

/** The screen a page is shown for. Its document stays the same, so one that adapts to its width adapts to this. */
export type ScreenSize = "full" | "desktop" | "tablet" | "phone";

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
  /** What the page logged since it was loaded. */
  logs: LogLine[];
  clearLogs: () => void;
  /** The person is pointing at something in the page. Only pages of the project can be pointed into. */
  picking: boolean;
  setPicking: (on: boolean) => void;
  /** Where a page of a server says it is. */
  wentTo: React.MutableRefObject<string>;
  /** It was sent somewhere, and has not said yet where it came out. */
  arriving: React.MutableRefObject<boolean>;
  /** Called by whoever draws a page that can be talked to. Returns what ends that. */
  listen: (frame: HTMLIFrameElement) => () => void;
}

const MOST_LINES = 300;

export function usePages(start: BrowserPage, onPicked?: (thing: PickedThing, at: string) => void): PageView {
  const [history, setHistory] = React.useState<BrowserHistory>(() => startHistory(start));
  const [title, setTitle] = React.useState("");
  const [loads, setLoads] = React.useState(0);
  const [size, setSize] = React.useState<ScreenSize>("full");
  const frame = React.useRef<HTMLIFrameElement | null>(null);
  const [logs, setLogs] = React.useState<LogLine[]>([]);
  const [picking, setPicking] = React.useState(false);
  const line = React.useRef<PageLine | null>(null);
  const wentTo = React.useRef("");
  const arriving = React.useRef(false);
  const now = React.useRef({ onPicked, at: "" });
  now.current = { onPicked, at: displayAddress(currentPage(history)) };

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

  const listen = React.useCallback((el: HTMLIFrameElement) => {
    let waiting: LogLine[] = [];
    let drawn = 0;
    const draw = () => {
      drawn = 0;
      const more = waiting;
      waiting = [];
      setLogs((l) => [...l, ...more].slice(-MOST_LINES));
    };
    const mine = lineTo(el, (n) => {
      if (n.kind === "ready") {
        waiting = [];
        setLogs([]);
        setPicking(false);
      } else if (n.kind === "log") {
        waiting.push(n.line);
        drawn ||= requestAnimationFrame(draw);
      } else if (n.kind === "at") {
        setTitle(n.title);
        wentTo.current = n.path;
        // It went there itself: that is a step on the way, and nothing to load again.
        // Where a server sent it on to is the same step, or the way back would lead here again.
        const step = arriving.current ? replacePage : pushPage;
        arriving.current = false;
        setHistory((h) => {
          const cur = currentPage(h);
          return cur.kind === "server" ? step(h, { ...cur, path: n.path }) : h;
        });
      } else if (n.kind === "unpicked") setPicking(false);
      else if (n.kind === "picked") {
        setPicking(false);
        now.current.onPicked?.(n.thing, now.current.at);
      }
    });
    line.current = mine;
    return () => {
      cancelAnimationFrame(drawn);
      mine.close();
      if (line.current === mine) line.current = null;
    };
  }, []);
  React.useEffect(() => line.current?.pick(picking), [picking]);
  const clearLogs = React.useCallback(() => setLogs([]), []);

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
    logs,
    clearLogs,
    picking,
    setPicking,
    wentTo,
    arriving,
    listen,
  };
}
