/**
 * Fetches the pages people go to next while nothing else is going on, so that
 * a press on the menu opens one that is already there.
 *
 * One at a time, only once the page itself has come to rest, and not at all
 * where data is dear or the line is slow. What is behind the pointer is fetched
 * by `MenuLink` anyway, whatever this decides.
 */

/** In the order in which they are wanted. Each brings little that the ones before it did not. */
export const NEXT_PAGES = ["/chat", "/models", "/news", "/code", "/compare", "/learn", "/projects", "/cost", "/playground"];

interface Line {
  saveData?: boolean;
  effectiveType?: string;
}

/** Whether this visitor can afford pages that may never be opened. */
export function canWarm(line: Line | undefined, wide: boolean): boolean {
  return wide && !line?.saveData && (!line?.effectiveType || line.effectiveType === "4g");
}

/** Runs it when nothing else is going on. Gives back what calls it off. */
export const whenIdle = (then: () => void): (() => void) => {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(then, { timeout: 4_000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(then, 400);
  return () => clearTimeout(id);
};

/** The line this visitor is on, where the browser says. */
export const lineNow = (): Line | undefined => (navigator as { connection?: Line }).connection;

/** Begins after `after` ms. Gives back what stops it. */
export function warmPages(prefetch: (href: string) => void, here: string, after = 2_500, between = 350): () => void {
  if (!canWarm(lineNow(), window.innerWidth >= 1024)) return () => {};
  const left = NEXT_PAGES.filter((p) => p !== here && !here.startsWith(`${p}/`));
  let cancel = () => {};
  let timer: ReturnType<typeof setTimeout>;
  const next = () => {
    cancel = whenIdle(() => {
      const href = left.shift();
      if (!href) return;
      // Nobody looks at it: it waits until somebody does.
      if (document.visibilityState === "visible") prefetch(href);
      else left.unshift(href);
      timer = setTimeout(next, document.visibilityState === "visible" ? between : 5_000);
    });
  };
  timer = setTimeout(next, after);
  return () => {
    clearTimeout(timer);
    cancel();
  };
}
