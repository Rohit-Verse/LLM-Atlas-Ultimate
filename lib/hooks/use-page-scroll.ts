"use client";

import * as React from "react";

/** The part of a page that scrolls: a box under the page's bar, not the window. */
export const pageScroller = (): HTMLElement | null => document.querySelector<HTMLElement>("[data-page-scroll]");

/** Where each page of this visit was left. */
const left = new Map<string, number>();

/**
 * Back returns to where a page was left; any other way in starts at the top.
 * A browser does this by itself for the window, and only for the window.
 */
export function useScrollMemory(key: string): React.RefCallback<HTMLElement> {
  const box = React.useRef<HTMLElement | null>(null);
  const back = React.useRef(false);

  React.useEffect(() => {
    const onPop = () => void (back.current = true);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const to = back.current ? (left.get(key) ?? 0) : 0;
    back.current = false;
    el.scrollTop = to;
    // What was far down may still be on its way.
    let tries = to ? 30 : 0;
    let frame = 0;
    const again = () => {
      if (!tries-- || Math.abs(el.scrollTop - to) < 2) return;
      el.scrollTop = to;
      frame = requestAnimationFrame(again);
    };
    frame = requestAnimationFrame(again);
    const onScroll = () => {
      if (tries <= 0 || Math.abs(el.scrollTop - to) < 2) left.set(key, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
    };
  }, [key]);

  return React.useCallback((el: HTMLElement | null) => void (box.current = el), []);
}
