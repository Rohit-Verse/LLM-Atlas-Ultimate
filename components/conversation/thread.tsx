"use client";

import * as React from "react";
import { ArrowDown, Paperclip } from "lucide-react";
import { wantsCalm } from "@/lib/motion";
import { cn } from "@/lib/utils";

const ToTop = React.createContext<((el: HTMLElement) => void) | null>(null);

/**
 * Puts an element at the top of the view and leaves the answer room to grow
 * under it, so a reply is read from its beginning instead of being chased.
 *
 * The room is the `--room` variable: set `min-height: var(--room)` on the
 * element that was put there.
 */
export const useToTop = () => React.useContext(ToTop);

/**
 * The conversation column: turns that scroll, and the message box under them.
 *
 * With nothing said yet the box sits in the middle under a greeting. It is the
 * same element in both places, so sending a first message moves it down
 * without losing what is typed or where the cursor is.
 */
export function Thread({
  turns,
  greeting,
  suggestions,
  above,
  composer,
  footnote,
  running,
  /** Changes when another conversation is shown: the view goes to its end. */
  resetKey,
  onFiles,
  banner,
}: {
  /** Null shows the greeting instead. */
  turns: React.ReactNode | null;
  greeting: React.ReactNode;
  suggestions?: React.ReactNode;
  /** Between the turns and the box: a question, a plan, a notice. */
  above?: React.ReactNode;
  composer: React.ReactNode;
  footnote?: React.ReactNode;
  running: boolean;
  resetKey: string;
  /** Files dropped anywhere on the conversation. */
  onFiles?: (files: FileList) => void;
  banner?: React.ReactNode;
}) {
  const empty = turns === null;
  const [drag, setDrag] = React.useState(0);

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragEnter={(e) => {
        if (!onFiles || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag((n) => n + 1);
      }}
      onDragOver={(e) => {
        if (onFiles && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={() => setDrag((n) => Math.max(0, n - 1))}
      onDrop={(e) => {
        setDrag(0);
        if (!onFiles || !e.dataTransfer.files.length) return;
        e.preventDefault();
        onFiles(e.dataTransfer.files);
      }}
    >
      {drag > 0 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-action/50 bg-background/85"
        >
          <div className="text-center">
            <Paperclip className="mx-auto mb-2 size-6 text-action" />
            <p className="text-sm font-medium text-foreground">Drop files to attach</p>
          </div>
        </div>
      )}
      {banner}
      {empty ? (
        <div className="flex min-h-0 flex-1 flex-col justify-end overflow-y-auto px-4 pb-6 pt-10 text-center">{greeting}</div>
      ) : (
        <Scroller running={running} resetKey={resetKey}>
          {turns}
        </Scroller>
      )}
      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 sm:px-4">
        {above}
        {composer}
        {!empty && <div className="h-3 sm:h-4" />}
        {footnote}
      </div>
      {empty && <div className="min-h-0 flex-[1.3] overflow-y-auto px-4 pt-4">{suggestions}</div>}
    </div>
  );
}

/** Space above what is put at the top of the view. */
const GAP = 20;

/** Follows the newest content until the reader scrolls up, and offers the way back. */
function Scroller({ children, running, resetKey }: { children: React.ReactNode; running: boolean; resetKey: string }) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  /**
   * Only the reader scrolling *up* stops following. "More than 80px from the
   * end" was also true for a moment whenever content grew, which could strand
   * the view mid-conversation with nobody having touched it.
   */
  const follow = React.useRef(true);
  const lastTop = React.useRef(0);
  /** Something was put at the top, so the end is only followed once the reader goes there. */
  const placed = React.useRef(false);
  /** When the reader last scrolled by hand. Scrolling done here does not count as theirs. */
  const touched = React.useRef(0);
  const [away, setAway] = React.useState(false);
  const measure = React.useCallback(() => {
    const el = scrollRef.current;
    if (el) setAway(!follow.current && el.scrollHeight - el.scrollTop - el.clientHeight > 60);
  }, []);
  const room = React.useCallback(() => {
    const el = scrollRef.current;
    contentRef.current?.style.setProperty("--room", placed.current && el ? `${el.clientHeight - GAP - 28}px` : "0px");
  }, []);
  const toTop = React.useCallback(
    (target: HTMLElement) => {
      const el = scrollRef.current;
      if (!el) return;
      placed.current = true;
      follow.current = false;
      room();
      const top = el.scrollTop + target.getBoundingClientRect().top - el.getBoundingClientRect().top - GAP;
      el.scrollTo({ top, behavior: wantsCalm() ? "auto" : "smooth" });
      setAway(false);
    },
    [room],
  );

  const pin = React.useCallback(() => {
    const el = scrollRef.current;
    // Instant: a smooth scroll restarted on every streamed line stutters.
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  const toEnd = React.useCallback(() => {
    follow.current = true;
    setAway(false);
    pin();
  }, [pin]);

  React.useLayoutEffect(() => {
    placed.current = false;
    room();
    toEnd();
  }, [resetKey, toEnd, room]);
  React.useEffect(() => {
    if (running && !placed.current) toEnd();
  }, [running, toEnd]);
  React.useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      room();
      if (follow.current) pin();
      else measure();
    });
    ro.observe(content);
    // The column gets shorter when the message box grows, which moves the end too.
    if (scrollRef.current) ro.observe(scrollRef.current);
    return () => ro.disconnect();
  }, [pin, room, measure]);

  const byHand = () => void (touched.current = Date.now());

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        // `overflow-x-hidden` on purpose: with only one axis set the other
        // computes to `auto`, and anything that did not wrap scrolled it all.
        className="h-full overflow-y-auto overflow-x-hidden"
        onWheel={byHand}
        onTouchMove={byHand}
        onPointerDown={byHand}
        onKeyDown={byHand}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          if (gap < 60 && (!placed.current || Date.now() - touched.current < 800)) follow.current = true;
          else if (el.scrollTop < lastTop.current - 2) follow.current = false;
          lastTop.current = el.scrollTop;
          measure();
        }}
      >
        <div ref={contentRef} className="mx-auto max-w-3xl px-4 pb-6 pt-5 sm:px-5">
          <ToTop.Provider value={toTop}>{children}</ToTop.Provider>
        </div>
      </div>
      {away && (
        <button
          type="button"
          onClick={() => {
            follow.current = true;
            setAway(false);
            scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
          }}
          aria-label="Go to the latest message"
          className="absolute bottom-3 left-1/2 z-10 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-border bg-surface text-muted-foreground shadow-lift transition-colors hover:text-foreground"
        >
          <ArrowDown className="size-4" />
        </button>
      )}
    </div>
  );
}

/** One plain suggestion under the message box of an empty conversation. */
export function Suggestion({
  icon: Icon,
  children,
  onClick,
  disabled,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex min-h-9 items-center gap-2 rounded-full border border-border px-3.5 text-sm text-muted-foreground transition-colors",
        "hover:border-border-strong hover:bg-surface-2/60 hover:text-foreground disabled:opacity-50",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
      )}
    >
      {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
      {children}
    </button>
  );
}
