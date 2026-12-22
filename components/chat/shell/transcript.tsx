"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, Paperclip } from "lucide-react";
import { MessageBubble } from "@/components/chat/message-bubble";
import { ROOT } from "@/lib/chat/tree";
import type { ChatMessage } from "@/lib/chat/types";

type BubbleProps = React.ComponentProps<typeof MessageBubble>;

/** The bubble handlers, every one identity-stable so the memo holds. */
export type TranscriptHandlers = Pick<
  BubbleProps,
  | "onSibling"
  | "onPin"
  | "onOpenArtifact"
  | "onRegenerate"
  | "onEdit"
  | "onFork"
  | "onContinue"
  | "onOpenSettings"
  | "onResume"
  | "onSecondOpinion"
>;

/**
 * Turns this far from the end render lazily. Content-visibility skips layout
 * and paint for turns that are off screen, which is most of a long
 * conversation; the newest few always render, because they are the ones that
 * change while a reply streams and the ones the scroll follows.
 */
const ALWAYS_RENDERED = 4;
const LAZY: React.CSSProperties = { contentVisibility: "auto", containIntrinsicSize: "auto 180px" };

export interface TranscriptProps {
  messages: ChatMessage[];
  childrenByParent: Map<string, string[]>;
  modelName: string;
  streaming: boolean;
  /** Live output of the running reply's tools. */
  toolProgress: Record<string, string>;
  tts: BubbleProps["tts"];
  conversationId: string | null;
  handlers: TranscriptHandlers;
  /** Shown above the turns (the no-provider banner). */
  banner?: React.ReactNode;
  /** Shown instead of the turns when there are none. */
  empty: React.ReactNode;
  /** Files dropped anywhere on the conversation. */
  onFiles: (files: FileList) => void;
}

/**
 * The conversation: its turns, the scroll that follows a streaming reply, the
 * page-wide drop zone, and "Jump to latest".
 */
export function Transcript(p: TranscriptProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  /**
   * Whether the view follows the newest content. A ref, because the resize
   * observer reads it; `atBottom` mirrors it for the "Jump to latest" button.
   *
   * Only the user scrolling *up* stops following. The old rule — "more than
   * 80px from the bottom" — was also true for a moment whenever content grew
   * under a smooth scroll still in flight, so a reload or a long answer could
   * strand the view mid-conversation with nobody having touched it.
   */
  const followRef = React.useRef(true);
  const lastTop = React.useRef(0);
  const [atBottom, setAtBottom] = React.useState(true);
  /** Files being dragged over; a counter because children fire enter/leave. */
  const [drag, setDrag] = React.useState(0);
  const { messages, streaming } = p;
  const isEmpty = messages.length === 0;

  const pin = React.useCallback(() => {
    const el = scrollRef.current;
    // Instant, not smooth: a smooth scroll restarted on every streamed line
    // cancels itself and stutters.
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  const follow = React.useCallback(() => {
    followRef.current = true;
    setAtBottom(true);
    pin();
  }, [pin]);

  // A new reply starting, or another conversation opening, is the user asking
  // to see the end of it.
  const firstId = messages[0]?.id;
  React.useEffect(() => {
    if (streaming) follow();
  }, [streaming, follow]);
  React.useLayoutEffect(() => {
    follow();
  }, [firstId, follow]);

  // Content that grows while followed — streamed text, a rendered chart, an
  // image that loaded — keeps the view at the end.
  React.useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (followRef.current) pin();
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [pin, isEmpty]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (gap < 80) followRef.current = true;
    else if (el.scrollTop < lastTop.current - 2) followRef.current = false;
    lastTop.current = el.scrollTop;
    setAtBottom(followRef.current);
  };
  const jumpToLatest = () => {
    followRef.current = true;
    setAtBottom(true);
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  };

  const lastIndex = messages.length - 1;
  return (
    <div
      className="relative min-h-0 flex-1"
      // The whole transcript takes dropped files, not only the composer: a file
      // dragged from the desktop lands wherever the pointer happens to be.
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDrag((n) => n + 1);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={() => setDrag((n) => Math.max(0, n - 1))}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDrag(0);
        p.onFiles(e.dataTransfer.files);
      }}
    >
      {drag > 0 && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-action/50 bg-background/80 backdrop-blur-sm"
        >
          <div className="text-center">
            <Paperclip className="mx-auto mb-2 size-6 text-action" />
            <p className="text-sm font-medium text-foreground">Drop files to attach</p>
            <p className="text-xs text-muted-foreground">Images, PDF, Word, spreadsheets, code</p>
          </div>
        </div>
      )}
      {/* `overflow-x-hidden` is load-bearing: setting only one axis to a
          non-`visible` value makes the other compute to `auto`, so the whole
          transcript got a horizontal scrollbar whenever anything refused to wrap. */}
      <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden">
        {p.banner}
        {isEmpty ? (
          p.empty
        ) : (
          <div ref={contentRef} className="mx-auto max-w-3xl space-y-6 px-4 py-6">
            {messages.map((m, i) => {
              const sibIds = p.childrenByParent.get(m.parentId ?? ROOT);
              const live = streaming && i === lastIndex && m.role === "assistant";
              const bubble = (
                <MessageBubble
                  message={m}
                  modelName={p.modelName}
                  streaming={live}
                  siblingCount={sibIds?.length ?? 1}
                  siblingIndex={Math.max(0, sibIds?.indexOf(m.id) ?? 0)}
                  tts={p.tts}
                  canAct={!streaming}
                  conversationId={p.conversationId}
                  // Only the reply being written has live tool output; the
                  // others get a stable undefined so their memo holds.
                  toolOutput={live ? p.toolProgress : undefined}
                  {...p.handlers}
                  // Carrying on only makes sense for the newest reply.
                  onResume={i === lastIndex ? p.handlers.onResume : undefined}
                />
              );
              // Always a wrapper, so a turn crossing the threshold changes
              // only its style and never remounts (which would fold its steps).
              return (
                <div
                  key={m.id}
                  // `auto` remembers the size it last rendered at, so the
                  // scrollbar stops guessing once a turn has been seen.
                  style={i < messages.length - ALWAYS_RENDERED ? LAZY : undefined}
                >
                  {bubble}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <AnimatePresence>
        {!atBottom && !isEmpty && (
          <motion.button
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            onClick={jumpToLatest}
            className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-surface/90 px-3 py-1.5 text-xs shadow-lift backdrop-blur"
          >
            <ArrowDown className="size-3.5 text-action" /> Jump to latest
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
